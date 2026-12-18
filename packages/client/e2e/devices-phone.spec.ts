import type { TestInfo } from '@playwright/test'

import { AccountMenuPage } from './pages/AccountMenuPage.js'
import { ActivatePage } from './pages/ActivatePage.js'
import { AddDeviceActivatePage } from './pages/AddDeviceActivatePage.js'
import { AddDeviceModalPage } from './pages/AddDeviceModalPage.js'
import { MyDevicesDialogPage } from './pages/MyDevicesDialogPage.js'
import { seedInvite } from './support/seed.js'
import { expect, test, type Locator, type Page } from './support/test.js'
import { enableVirtualAuthenticator } from './support/webauthn.js'

// "Мои устройства" and the join-approval modal on the owner's phone (section 2а of
// design/03): 360 × 728 CSS px at a device pixel ratio of ~3.5. At this width the old row put
// the name, a "Это устройство" chip and the revoke button side by side, and the name broke into
// one word per line.
const OWNER_NAME = 'Анна Ковалёва'

async function overflowing(root: Locator): Promise<string[]> {
  return await root.evaluate((element) => {
    const edge = element.getBoundingClientRect()
    return Array.from(element.querySelectorAll<HTMLElement>('*'))
      .filter((child) => {
        const box = child.getBoundingClientRect()
        if (box.width <= 1 || box.height <= 1) return false
        return box.right > edge.right + 0.5 || box.left < edge.left - 0.5
      })
      .map((child) => `${child.tagName} "${(child.textContent ?? '').trim().slice(0, 40)}"`)
  })
}

/** How many lines the text of `element` is laid out on. */
async function lines(element: Locator): Promise<number> {
  return await element.evaluate((node) => {
    const tops = new Set<number>()
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
    for (let text = walker.nextNode(); text !== null; text = walker.nextNode()) {
      const range = document.createRange()
      range.selectNodeContents(text)
      for (const rect of Array.from(range.getClientRects())) {
        if (rect.width > 0) tops.add(Math.round(rect.top))
      }
    }
    return tops.size
  })
}

async function snap(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  // Let the dialog's open animation settle before the picture is taken.
  await page.waitForTimeout(400)
  await testInfo.attach(name, {
    body: await page.screenshot({ animations: 'disabled' }),
    contentType: 'image/png',
  })
}

/** Every device name in the dialog sits on one line and nothing pokes out of it. */
async function expectTidy(dialog: Locator): Promise<void> {
  expect(await overflowing(dialog)).toEqual([])
  for (const name of await dialog.getByText(/ on |Chrome|Firefox|Safari/).all()) {
    expect(await lines(name)).toBe(1)
  }
}

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(`devices on the owner's phone (${colorScheme})`, () => {
    test.use({
      viewport: { width: 360, height: 728 },
      deviceScaleFactor: 3.5,
      isMobile: true,
      hasTouch: true,
      colorScheme,
    })

    test('my devices, the approval modal, a pending request and a revoke confirm fit 360 px', async ({
      page,
      browser,
      request,
    }, testInfo) => {
      test.slow()
      // A spec that ran earlier on this worker may have left the server clock pinned in the
      // past or future, which expires the add-device code at once: pin it to now.
      await request.post('/api/test/time', { data: { ms: Date.now() } })

      const { token } = await seedInvite(request)
      await enableVirtualAuthenticator(page)
      const activate = new ActivatePage(page)
      await activate.gotoActivate(token)
      await activate.fillName(OWNER_NAME)
      await activate.submitRegister()
      await activate.waitForBoardRedirect()

      const accountMenu = new AccountMenuPage(page, OWNER_NAME)
      await accountMenu.openMyDevices()
      const myDevices = new MyDevicesDialogPage(page)
      await expect(myDevices.dialog).toBeVisible()
      await expect(myDevices.dialog.getByText('Ваше устройство')).toBeVisible()
      await expect(myDevices.dialog.getByRole('button', { name: 'Отозвать' })).toHaveCount(0)
      await expectTidy(myDevices.dialog)
      await snap(page, testInfo, `${colorScheme}-1-only-this-device`)

      // Device B asks to join: the owner's add-device modal flips to the approval card.
      await myDevices.openAddDevice()
      const modal = new AddDeviceModalPage(page)
      await modal.confirmIdentity()
      const code = (await modal.readCode()).replace('-', '')

      const contextB = await browser.newContext()
      const pageB = await contextB.newPage()
      await enableVirtualAuthenticator(pageB)
      const addDeviceB = new AddDeviceActivatePage(pageB)
      await addDeviceB.gotoAddDevice(code)
      await addDeviceB.createPasskey()
      await expect(addDeviceB.waitingHeading).toBeVisible()

      await modal.waitForPendingDevice()
      await expectTidy(modal.dialog)
      // The QR code of the previous step must not linger in the approval card.
      expect(
        await modal.dialog.evaluate(
          (node) =>
            Array.from(node.querySelectorAll('svg')).filter(
              (svg) => svg.getBoundingClientRect().width > 60,
            ).length,
        ),
      ).toBe(0)
      const heading = await modal.pendingHeading.boundingBox()
      const close = await modal.closeButton.boundingBox()
      expect(heading).not.toBeNull()
      expect(close).not.toBeNull()
      if (heading && close) {
        const headingText = await modal.pendingHeading.evaluate((node) => {
          const range = document.createRange()
          range.selectNodeContents(node)
          const box = range.getBoundingClientRect()
          return { right: box.right, top: box.top }
        })
        // The heading's text keeps clear of the close button in the corner.
        expect(headingText.right <= close.x || headingText.top >= close.y + close.height).toBe(true)
      }
      await snap(page, testInfo, `${colorScheme}-2-approval-modal`)

      // The same request from the devices dialog: its buttons sit under the text.
      await modal.close()
      await expect(modal.dialog).not.toBeVisible()
      const deny = myDevices.dialog.getByRole('button', { name: 'Отклонить' })
      const approve = myDevices.dialog.getByRole('button', { name: 'Подтвердить' })
      await expect(approve).toBeVisible()
      await expectTidy(myDevices.dialog)
      const denyBox = await deny.boundingBox()
      const approveBox = await approve.boundingBox()
      expect(denyBox && approveBox && Math.abs(denyBox.y - approveBox.y) < 1).toBe(true)
      expect(denyBox && denyBox.width > 100).toBe(true)
      await snap(page, testInfo, `${colorScheme}-3-pending-request`)

      await approve.click()
      await expect(myDevices.dialog.getByText('Другие устройства')).toBeVisible()
      await expect(myDevices.dialog.getByRole('button', { name: 'Отозвать' })).toHaveCount(1)
      await expectTidy(myDevices.dialog)
      await snap(page, testInfo, `${colorScheme}-4-two-devices`)

      await myDevices.dialog.getByRole('button', { name: 'Отозвать' }).click()
      await expect(
        myDevices.dialog.getByText('Отозвать это устройство? Оно потеряет доступ.'),
      ).toBeVisible()
      await expectTidy(myDevices.dialog)
      await snap(page, testInfo, `${colorScheme}-5-revoke-confirm`)

      await contextB.close()
    })
  })
}
