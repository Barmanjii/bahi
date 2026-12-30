import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

const dialog = (page: Page) => page.getByRole('dialog')
const html = (page: Page) => page.locator('html')

/** Makes a book and waits until it is open. */
async function newBook(page: Page, name: string, template: string, design: string) {
  await page.goto('/#/month')
  await page.getByRole('button', { name: /Your books/ }).click()
  await dialog(page).getByRole('button', { name: 'New book' }).click()
  await dialog(page).getByLabel('Name').fill(name)
  await dialog(page).getByRole('radio', { name: template }).check()
  await dialog(page).getByRole('button', { name: design }).click()
  await dialog(page).getByRole('button', { name: 'Create book' }).click()
  await expect(page.getByRole('button', { name: `${name}. Your books` })).toBeVisible()
}

async function deleteBook(page: Page, name: string) {
  await page.goto('/#/settings')
  await page.getByRole('button', { name: 'Delete this book' }).click()
  await dialog(page).getByLabel(/to confirm/).fill(name)
  await dialog(page).getByRole('button', { name: 'Delete book' }).click()
  await expect(page.getByRole('button', { name: 'Home. Your books' })).toBeVisible()
}

test('make a book from a template, switch between books, then delete it', async ({ page }, info) => {
  const name = `Tea stall ${info.project.name}`
  await newBook(page, name, 'Small business', 'Office ledger')
  await expect(html(page)).toHaveAttribute('data-cover', 'green')
  await page.goto('/#/settings')
  await expect(page.getByRole('button', { name: 'Stock and materials' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('button', { name: `${name}. Your books` })).toBeVisible()
  await page.getByRole('button', { name: /Your books/ }).click()
  await dialog(page).getByRole('button', { name: /Home/ }).click()
  await expect(html(page)).toHaveAttribute('data-cover', 'red')
  await page.getByRole('button', { name: /Your books/ }).click()
  await dialog(page).getByRole('button', { name }).click()
  await deleteBook(page, name)
})

test('change how a book looks, and it is remembered', async ({ page }, info) => {
  const name = `Looks ${info.project.name}`
  await newBook(page, name, 'Blank', 'Bahi khata')
  await page.goto('/#/settings')
  const choose = async (label: string) => { await page.locator('.choice label').filter({ hasText: new RegExp(`^${label}$`) }).click() }
  await choose('Plum'); await expect(html(page)).toHaveAttribute('data-cover', 'plum')
  await choose('Pencil'); await expect(html(page)).toHaveAttribute('data-pen', 'pencil')
  await choose('Squared'); await expect(html(page)).toHaveAttribute('data-paper', 'squared')
  await choose('Digital'); await expect(html(page)).toHaveAttribute('data-style', 'digital')
  await expect(html(page)).toHaveAttribute('data-pen', 'none')
  await page.reload()
  await expect(html(page)).toHaveAttribute('data-style', 'digital')
  await expect(page.locator('.cover')).toHaveCount(0)
  await choose('Paper book')
  await expect(html(page)).toHaveAttribute('data-pen', 'pencil')
  await expect(html(page)).toHaveAttribute('data-paper', 'squared')
  await deleteBook(page, name)
})
