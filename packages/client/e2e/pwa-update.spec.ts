import { BoardPage } from './pages/BoardPage.js'
import { HeaderPage } from './pages/HeaderPage.js'
import { expect, test, type Page } from './support/test.js'

/**
 * A new release must announce itself instead of replacing the page silently. A second build is not
 * needed to get there: registering the same worker under another script URL is, for the browser,
 * an update of the `/board/` registration, so it installs and then waits — and the board reaches the
 * same `waiting` path in `registerSW` (as an "external" worker) that a real deploy takes.
 */
async function loadControlledBoard(page: Page) {
  // The worker's scope is /board/: `ready` on a page opened at / never settles.
  await page.goto('/board/')
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready
  })
  // The first visit installs the worker but is not controlled by it (no clientsClaim in prompt
  // mode); a real user always comes back to a controlled page, so the test does too.
  await page.reload()
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
    .toBe(true)
}

async function publishNewRelease(page: Page) {
  await page.evaluate(async () => {
    await navigator.serviceWorker.register('/sw.js?e2e-release=2', { scope: '/board/' })
  })
}

// Two full precaches (the first install and the new release) do not fit the default 30 s on a
// loaded machine.
test.describe.configure({ timeout: 60_000 })

test('a waiting release shows the toast and the account menu keeps offering it', async ({
  page,
}) => {
  await loadControlledBoard(page)
  await publishNewRelease(page)

  const toast = page.getByTestId('update-toast')
  // The new worker precaches the whole release (~150 files) before it waits.
  await expect(toast).toBeVisible({ timeout: 20_000 })
  await expect(toast).toContainText('Вышла новая версия')

  await toast.getByRole('button', { name: 'Позже' }).click()
  await expect(toast).toBeHidden()
  await expect(page.getByTestId('account-menu-update-badge')).toBeVisible()
})

test('«Обновить» activates the waiting release and reloads the page', async ({ page }) => {
  await loadControlledBoard(page)
  await page.evaluate(() => {
    ;(window as unknown as { __beforeUpdate?: boolean }).__beforeUpdate = true
  })
  await publishNewRelease(page)

  const toast = page.getByTestId('update-toast')
  // The new worker precaches the whole release (~150 files) before it waits.
  await expect(toast).toBeVisible({ timeout: 20_000 })
  const reloaded = page.waitForEvent('load')
  await toast.getByRole('button', { name: 'Обновить' }).click()
  await reloaded

  expect(
    await page.evaluate(
      () => (window as unknown as { __beforeUpdate?: boolean }).__beforeUpdate ?? false,
    ),
  ).toBe(false)
})

test('the toast waits under an open modal dialog and returns when it closes', async ({ page }) => {
  await loadControlledBoard(page)
  const board = new BoardPage(page)
  await new HeaderPage(page).addWidget('Часы')
  await expect(board.widgetCards).toHaveCount(1)
  await publishNewRelease(page)

  const toast = page.getByTestId('update-toast')
  // The new worker precaches the whole release (~150 files) before it waits.
  await expect(toast).toBeVisible({ timeout: 20_000 })

  // A modal dialog (here the fullscreen view) turns pointer events off outside itself: a toast left
  // on top of it would cover the dialog's bottom buttons and take no taps of its own.
  await board.expandCard(0)
  await expect(page.getByRole('dialog')).toBeVisible()
  await expect(toast).toBeHidden()

  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toBeHidden()
  await expect(toast).toBeVisible()
  await toast.getByRole('button', { name: 'Позже' }).click()
  await expect(toast).toBeHidden()
})

test('the board worker lives at /board/ and retires the one older releases registered at /', async ({
  page,
}) => {
  /** Scope paths of this origin's registrations; null while a navigation replaces the page. */
  const scopes = () =>
    page
      .evaluate(async () => {
        const registrations = await navigator.serviceWorker.getRegistrations()
        return registrations
          .map((registration) => ({
            scope: new URL(registration.scope).pathname,
            active: registration.active !== null,
          }))
          .sort((a, b) => a.scope.localeCompare(b.scope))
      })
      .catch(() => null)

  await page.goto('/board/')
  // What a device that ran the board before the move to /board/ still has: an active worker at /.
  // Its activation is an external worker taking over, and registerSW reloads the board for it,
  // so the wait below polls across that reload instead of awaiting inside the page.
  await page.evaluate(async () => {
    await navigator.serviceWorker.register('/sw.js?e2e-old-root=1', { scope: '/' })
  })
  // Two full precaches (the old worker's and the board's) on a loaded machine.
  await expect
    .poll(async () => (await scopes())?.find((entry) => entry.scope === '/')?.active ?? false, {
      timeout: 30_000,
    })
    .toBe(true)

  await page.reload()
  await expect
    .poll(async () => (await scopes())?.map((entry) => entry.scope) ?? null, { timeout: 20_000 })
    .toEqual(['/board/'])
})
