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
