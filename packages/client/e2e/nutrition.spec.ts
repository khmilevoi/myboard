import { BoardPage } from './pages/BoardPage.js'
import { HeaderPage } from './pages/HeaderPage.js'
import { OverlayPage } from './pages/OverlayPage.js'
import { seedSession } from './support/gate.js'
import { expect, test } from './support/test.js'

const DAY = 86_400_000

/** The Monday (YYYY-MM-DD) of the Europe/Warsaw week containing `at`. */
function warsawMonday(at: number): string {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw' }).format(at)
  const ms = Date.parse(`${today}T00:00:00Z`)
  const weekday = (new Date(ms).getUTCDay() + 6) % 7
  return new Date(ms - weekday * DAY).toISOString().slice(0, 10)
}

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10)
}

/** A v1 week of invented values; only Monday has food, so it is in the past or today. */
function week(mondayKcal: number) {
  const weekStart = warsawMonday(Date.now())
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    weekStart,
    targetKcal: 14000,
    days: Array.from({ length: 7 }, (_, index) => ({
      date: addDays(weekStart, index),
      kcal: index === 0 ? mondayKcal : null,
      estimated: false,
      complete: false,
      expenditureKcal: null,
    })),
    workouts: 1,
    workoutGoal: 4,
  }
}

test.beforeEach(async ({ request }) => {
  await request.post('/api/test/reset')
  // The card judges "this week" by the browser clock; keep the server on real time too.
  await request.post('/api/test/time', { data: { ms: Date.now() } })
})

test('a picked v1 file lands in the signed-in account only', async ({
  page,
  playwright,
  baseURL,
}) => {
  await seedSession(page.request)
  await page.goto('/')

  const board = new BoardPage(page)
  await new HeaderPage(page).addWidget('Питание')
  await expect(board.widgetCards).toHaveCount(1)
  const card = board.getCard(0)
  await expect(card.getByTestId('nutrition-empty')).toBeVisible()

  // The standard UI path: the card's file input, sent with the board's own session.
  await card.getByTestId('nutrition-import-input').setInputFiles({
    name: 'week.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(week(2140))),
  })
  await expect(card.getByTestId('nutrition-eaten')).toHaveText('2 140')
  await expect(card.getByTestId('nutrition-remaining')).toHaveText('осталось 11 860')

  // Without a session the module refuses the import outright.
  const anonymous = await playwright.request.newContext({ baseURL })
  try {
    const refused = await anonymous.post('/api/modules/health/actions/importNutrition', {
      headers: { 'X-Requested-With': 'MyBoard' },
      data: { payload: week(9999) },
    })
    expect(refused.ok()).toBe(false)
  } finally {
    await anonymous.dispose()
  }

  // Another account imports its own, newer week: it must never reach this account's card.
  const other = await playwright.request.newContext({ baseURL })
  try {
    await seedSession(other)
    const stored = await other.post('/api/modules/health/actions/importNutrition', {
      headers: { 'X-Requested-With': 'MyBoard' },
      data: { payload: week(3333) },
    })
    expect(stored.ok()).toBe(true)
  } finally {
    await other.dispose()
  }

  // Fullscreen reads the same key and still shows only this account's week.
  await board.expandCard(0)
  const overlay = new OverlayPage(page)
  await overlay.waitForOpen()
  await expect(overlay.dialog.getByTestId('nutrition-eaten')).toHaveText('2 140')
  await expect(overlay.dialog.getByText('Пока нет совпавших полных дней')).toBeVisible()

  // A reload reads the stored week back from the server.
  await page.reload()
  await expect(new BoardPage(page).getCard(0).getByTestId('nutrition-eaten')).toHaveText('2 140')
})
