import { expect, test } from '@playwright/test'

const PAGES = { month: /\d{4}$/, year: /^\d{4}$/, transactions: 'Transactions', inbox: 'Inbox', patterns: 'Spend less', accounts: 'Cards and accounts', repeating: 'Repeating charges', loans: 'Loans', insurance: 'Insurance', settings: 'Settings' }

for (const [page, title] of Object.entries(PAGES)) {
  test(`${page} opens cleanly and fits the screen`, async ({ page: tab }) => {
    const errors: string[] = []
    tab.on('pageerror', (e) => errors.push(e.message))
    tab.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
    await tab.goto(`/#/${page}`)
    await expect(tab.getByRole('heading', { level: 1 })).toHaveText(title)
    expect(await tab.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
    expect(errors).toEqual([])
  })
}

test('links under a group leave room for a finger', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Only for touch screens')
  await page.goto('/#/repeating')
  for (const name of ['Add to this group', 'Rename']) expect((await page.getByRole('button', { name }).first().boundingBox())!.height).toBeGreaterThanOrEqual(40)
})

test('a laptop screen shows what is next to pay in the menu, and wide pages use both columns', async ({ page }) => {
  await page.setViewportSize({ width: 1536, height: 730 })
  await page.goto('/#/settings')
  const next = page.getByRole('link', { name: /Coming up/ })
  await expect(next).toBeVisible()
  const first = await next.locator('> span').first().boundingBox(), buttons = await page.getByRole('button', { name: 'Add statement' }).first().boundingBox()
  expect(first!.y + first!.height).toBeLessThanOrEqual(buttons!.y)
  const [left, right] = await Promise.all(['Categories and monthly limits', 'Your data'].map((name) => page.getByRole('heading', { name }).boundingBox()))
  expect(right!.x).toBeGreaterThan(left!.x + 300)
  // Too low a window has no room, so nothing is shown half.
  await page.setViewportSize({ width: 1100, height: 500 })
  await expect(next).toBeHidden()
})
