import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

const dialog = (page: Page) => page.locator('dialog')
const add = async (page: Page) => {
  await page.goto('/#/transactions')
  await page.getByRole('button', { name: /Add entry|\+ Entry/ }).click()
  await expect(dialog(page)).toBeVisible()
}

test('a dialog starts in its first field, except on a touch screen', async ({ page }, info) => {
  await add(page)
  const inField = await page.evaluate(() => document.activeElement?.getAttribute('name'))
  expect(inField).toBe(info.project.name === 'phone' ? null : 'amount')
})

test('what was typed is not lost to Escape or a press outside', async ({ page }) => {
  await add(page)
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await add(page)
  await dialog(page).getByLabel('What it was for').fill('Kite string')
  for (const leave of [() => page.keyboard.press('Escape'), () => page.mouse.click(4, 4), () => dialog(page).getByRole('button', { name: 'Close', exact: true }).click()]) {
    await leave()
    await dialog(page).getByRole('button', { name: 'Keep editing' }).click()
    await expect(dialog(page).getByLabel('What it was for')).toHaveValue('Kite string')
  }
  await dialog(page).getByRole('button', { name: 'Close', exact: true }).click()
  await dialog(page).getByRole('button', { name: 'Discard' }).click()
  await expect(dialog(page)).toHaveCount(0)
})

test('a dialog shows that it is saving, stays open, and says in itself why it failed', async ({ page }) => {
  await add(page)
  await dialog(page).getByLabel('Amount').fill('12')
  await dialog(page).getByLabel('What it was for').fill('Kite string')
  let answer = () => {}
  const held = new Promise<void>((done) => { answer = done })
  await page.route('**/transactions', async (r) => {
    if (r.request().method() !== 'POST') return r.fallback()
    await held
    await r.fulfill({ status: 500, json: { error: 'The disk is full.' } })
  })
  const save = dialog(page).getByRole('button', { name: 'Add entry' })
  await save.click()
  await expect(save).toBeDisabled()
  await expect(save).toHaveAttribute('aria-busy', 'true')
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toBeVisible()
  answer()
  await expect(dialog(page).getByRole('alert')).toBeInViewport()
  await expect(dialog(page).getByRole('alert')).toContainText('The disk is full.')
  await expect(save).toBeEnabled()
  await expect(dialog(page).getByLabel('What it was for')).toHaveValue('Kite string')
})
