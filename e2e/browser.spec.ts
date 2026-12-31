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

  for (const where of ['month', 'year', 'accounts', 'card?id=4', 'repeating', 'loans', 'inbox', 'patterns', 'insurance', 'settings']) {
    await page.goto(`/#/${where}`)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.getByRole('alert')).toHaveCount(0)
  }
  const file = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export everything' }).click()
  expect((await file).suggestedFilename()).toMatch(/^bahi-home-.*\.json$/)

  await page.getByRole('button', { name: 'Start again' }).click()
  await page.goto('/#/transactions')
  await expect(page.locator('.entries li').first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Bus pass' })).toHaveCount(0)
  expect(outside).toEqual([])
  expect(problems).toEqual([])
})
