import { expect, test } from '@playwright/test'

test('the month thread can be read with the keyboard, and shows what is left after dues', async ({ page }) => {
  await page.goto('/#/month')
  const day = page.getByRole('slider', { name: 'Day' })
  const today = await day.getAttribute('aria-valuetext')
  await day.focus()
  for (let i = 0; i < 12; i++) await day.press('ArrowRight')
  await expect(day).not.toHaveAttribute('aria-valuetext', today!)
  await expect(page.locator('.readout')).toContainText('in the bank')
  await expect(page.locator('.thread .after')).toContainText('after what is due')
})

test('moving to another month redraws the thread', async ({ page }) => {
  await page.goto('/#/month')
  const title = page.getByRole('heading', { level: 1 }), before = await title.textContent()
  await page.getByRole('button', { name: 'Earlier month' }).click()
  await expect(title).not.toHaveText(before!)
  await expect(page.locator('.thread .after')).toHaveCount(0)
  await expect(page.locator('.leaf')).toHaveCount(0)
})

test('the year and loans have their own threads', async ({ page }) => {
  await page.goto('/#/year')
  await expect(page.getByRole('slider', { name: 'Month' })).toHaveAttribute('aria-valuetext', /kept so far/)
  await page.goto('/#/loans')
  await expect(page.locator('.thread .after')).toContainText('Clear by')
})

for (const width of [320, 768, 1024, 1920, 2560]) {
  test(`every page fits a ${width} pixel wide screen`, async ({ page }, info) => {
    test.skip(info.project.name !== 'laptop', 'Sizes are set here, so one run is enough')
    await page.setViewportSize({ width, height: 900 })
    const pages = { month: / \d{4}$/, year: /^\d{4}$/, transactions: 'Transactions', accounts: 'Cards and accounts', repeating: 'Repeating charges', loans: 'Loans', insurance: 'Insurance', settings: 'Settings' }
    for (const [where, title] of Object.entries(pages)) {
      await page.goto(`/#/${where}`)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(title)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), where).toBeLessThanOrEqual(0)
    }
  })
}
