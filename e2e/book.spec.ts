import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

const startEntry = async (page: Page) => {
  await page.goto('/#/month')
  await page.getByRole('button', { name: /Add entry|\+ Entry/ }).click()
  await page.getByLabel('What it was for').pressSequentially('Marigold garland')
}

test('the pen follows the writing, then lifts away', async ({ page }) => {
  await startEntry(page)
  const pen = page.locator('.writing-pen')
  await expect(pen).toHaveAttribute('data-down', '')
  const field = (await page.getByLabel('What it was for').boundingBox())!
  // The pen glides to each letter, so give it a moment to arrive.
  await expect.poll(async () => (await pen.boundingBox())!.x, { intervals: [30], timeout: 800 }).toBeGreaterThan(field.x + 60)
  expect((await pen.boundingBox())!.x).toBeLessThan(field.x + field.width)
  await expect(pen).not.toHaveAttribute('data-down')
})

test('the cover opens by itself and never blocks a click', async ({ page }) => {
  await page.goto('/#/month')
  await expect(page.locator('.cover')).toHaveCount(1)
  await page.getByRole('button', { name: 'Earlier month' }).click()
  await expect(page.locator('.cover')).toHaveCount(0)
  await page.reload()
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.locator('.cover')).toHaveCount(0)
})

test('with motion turned off there is no cover or moving pen, and the entry is still confirmed', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await startEntry(page)
  await expect(page.locator('.cover')).toHaveCount(0)
  await expect(page.locator('.writing-pen')).not.toHaveAttribute('data-down')
  await page.getByRole('dialog').getByLabel('Amount').fill('60')
  await page.getByRole('dialog').getByRole('button', { name: 'Add entry' }).click()
  await expect(page.getByRole('status')).toContainText('Marigold garland')
  await expect(page.locator('.slip-pen')).toHaveCSS('opacity', '0')
})
