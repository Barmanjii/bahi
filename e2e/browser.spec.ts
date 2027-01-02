import { expect, test } from '@playwright/test'

test('the demo without a server works, keeps changes in the browser, and can start again', async ({ page }) => {
  const outside: string[] = []
  page.on('request', (r) => { if (!r.url().startsWith('http://localhost') && !/^(blob|data):/.test(r.url())) outside.push(r.url()) })
  const problems: string[] = []
  page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()) })
  await page.goto('/#/transactions')
  await page.getByRole('button', { name: '+ Entry' }).click()
  await page.getByLabel('Amount').fill('321')
  await page.getByLabel('What it was for').fill('Bus pass')
  await page.locator('dialog').getByRole('button', { name: 'Add entry' }).click()
  await expect(page.getByRole('button', { name: 'Bus pass' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('button', { name: 'Bus pass' })).toBeVisible()

  for (const where of ['month', 'year', 'accounts', 'card?id=4', 'repeating', 'loans', 'patterns', 'insurance', 'settings']) {
    await page.goto(`/#/${where}`)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.getByRole('alert')).toHaveCount(0)
  }
  const file = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export everything' }).click()
  expect((await file).suggestedFilename()).toMatch(/^bahi-home-.*\.json$/)

  // The page reloads itself. Going on before that would send it back to where it was.
  const reloaded = page.waitForEvent('load')
  await page.getByRole('button', { name: 'Start again' }).click()
  await reloaded
  await page.goto('/#/transactions')
  await expect(page.locator('.entries li').first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Bus pass' })).toHaveCount(0)
  expect(outside).toEqual([])
  expect(problems).toEqual([])
})

test('the privacy policy opens at the address that Google is given', async ({ page }) => {
  await page.goto('/privacy.html')
  await expect(page).toHaveTitle('Privacy policy - Bahi')
  await expect(page.getByRole('heading', { level: 1, name: 'Privacy policy' })).toBeVisible()
  await expect(page.getByText('including the Limited Use requirements')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})
