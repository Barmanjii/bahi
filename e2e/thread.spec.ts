import { expect, test } from '@playwright/test'

test('the month thread can be read with the keyboard, and shows what is left at the end of the month', async ({ page }) => {
  await page.goto('/#/month')
  const day = page.getByRole('slider', { name: 'Day' })
  const today = await day.getAttribute('aria-valuetext')
  await day.focus()
  // On the 1st there is no earlier day to go to.
  const key = (await day.inputValue()) === '0' ? 'ArrowRight' : 'ArrowLeft'
  for (let i = 0; i < 12; i++) await day.press(key)
  await expect(day).not.toHaveAttribute('aria-valuetext', today!)
  await expect(page.locator('.readout')).toContainText('in the bank')
  const date = new Date(), last = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate()
  // On the last day nothing of the month is still ahead.
  if (date.getDate() === last) await expect(page.locator('.thread .after')).toHaveCount(0)
  else await expect(page.locator('.thread .after')).toContainText(` by ${last} `)
  await expect(day).toHaveAttribute('max', String(last - 1))
})

test('moving to another month redraws the thread', async ({ page }) => {
  await page.goto('/#/month')
  const title = page.getByRole('heading', { level: 1 }), before = await title.textContent()
  await page.getByRole('button', { name: 'Earlier month' }).click()
  await expect(title).not.toHaveText(before!)
  await expect(page.locator('.thread .after')).toHaveCount(0)
  await expect(page.locator('.dues')).toHaveCount(0)
  await expect(page.locator('.leaf')).toHaveCount(0)
})

test('loans have their own thread', async ({ page }) => {
  await page.goto('/#/loans')
  await expect(page.locator('.thread .after')).toContainText('Clear by')
})

for (const width of [320, 768, 1024, 1920, 2560]) {
  test(`every page fits a ${width} pixel wide screen`, async ({ page }, info) => {
    test.skip(info.project.name !== 'laptop', 'Sizes are set here, so one run is enough')
    await page.setViewportSize({ width, height: 900 })
    const pages = { month: / \d{4}$/, year: /^\d{4}$/, transactions: 'Transactions', inbox: 'Inbox', patterns: 'Spend less', accounts: 'Cards and accounts', repeating: 'Repeating charges', loans: 'Loans', insurance: 'Insurance', settings: 'Settings' }
    for (const [where, title] of Object.entries(pages)) {
      await page.goto(`/#/${where}`)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(title)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), where).toBeLessThanOrEqual(0)
    }
  })
}
