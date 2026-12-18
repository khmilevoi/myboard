import { expect, type Locator, type Page } from '@playwright/test'

export class BoardPage {
  readonly widgetCards: Locator
  readonly emptyState: Locator

  constructor(readonly page: Page) {
    this.widgetCards = page.locator('[data-testid="widget-card"]')
    this.emptyState = page.getByRole('heading', { name: 'Начните с первого виджета' })
  }

  getCard(index: number): Locator {
    return this.widgetCards.nth(index)
  }

  getGrip(index: number): Locator {
    return this.getCard(index).locator('.widget-drag-grip')
  }

  // The controls are hover-revealed on a desktop pointer and carry
  // `pointer-events: none` until then, so the card has to be hovered before the
  // click — Playwright checks the hit target before it moves the mouse.
  async expandCard(index: number): Promise<void> {
    await this.getCard(index).hover()
    await this.getCard(index).getByRole('button', { name: 'Развернуть' }).click()
  }

  // Delete lives in the card's «Ещё» menu behind a confirm step. Radix portals
  // the menu to the body, so its items are looked up on the page, not the card.
  //
  // Retried as a whole: a card still loading swaps the host's loading card for
  // the widget's own skeleton once its chunk arrives, and that swap unmounts an
  // open menu. Nothing is deleted until the last click, so a retry is safe.
  async removeCard(index: number): Promise<void> {
    const card = this.getCard(index)
    const menu = this.page.getByRole('menu')
    await expect(async () => {
      if (await menu.isVisible()) await this.page.keyboard.press('Escape')
      await card.hover()
      await card.getByRole('button', { name: 'Ещё' }).click({ timeout: 2_000 })
      await menu.getByRole('menuitem', { name: 'Удалить с доски' }).click({ timeout: 2_000 })
      await menu.getByRole('menuitem', { name: 'Удалить' }).click({ timeout: 2_000 })
    }).toPass({ timeout: 20_000 })
  }
}
