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
