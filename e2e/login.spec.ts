import { spawn } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'

test('the login is turned on, and each person sees only their own books', async ({ page }, info) => {
  // A server of its own, because every other test needs one without a login.
  const port = Number(new URL(info.project.use.baseURL!).port) + 50, url = `http://localhost:${port}`
  const server = spawn('node', ['--disable-warning=ExperimentalWarning', 'server/index.ts'], { env: { ...process.env, PORT: String(port), BAHI_DATA: mkdtempSync(join(tmpdir(), 'bahi-')) } })
  try {
    await new Promise<void>((ready) => server.stdout.on('data', (d) => { if (String(d).includes('is open')) ready() }))
    const dialog = page.getByRole('dialog')
    const fill = async (name: string, login: string, password: string, repeat = password) => {
      await dialog.getByLabel(/^(Your n|N)ame/).fill(name)
      await dialog.getByLabel(/to sign in with/).fill(login)
      await dialog.getByLabel('Password', { exact: false }).first().fill(password)
      await dialog.getByLabel('Password again').fill(repeat)
    }
    const signIn = async (login: string, password: string) => {
      await page.getByLabel('Phone number or name').fill(login)
      await page.getByLabel('Password').fill(password)
      await page.getByRole('button', { name: 'Sign in' }).click()
    }
    await page.goto(`${url}/#/settings`)
    await page.getByRole('button', { name: 'Turn on the login' }).click()
    await fill('Asha', '98765 43210', 'paper kite string', 'paper kite')
    await dialog.getByRole('button', { name: 'Turn on' }).click()
    await expect(dialog).toContainText('not the same')
    await dialog.getByLabel('Password again').fill('paper kite string')
    await dialog.getByRole('button', { name: 'Turn on' }).click()
    await expect(page.getByText('signed in now')).toBeVisible()
    await page.getByRole('button', { name: 'Rename book' }).click()
    await dialog.getByLabel('Name').fill('Asha at home')
    await dialog.getByRole('button', { name: 'Save name' }).click()
    await page.getByRole('button', { name: 'Add a profile' }).click()
    await fill('Ravi', 'ravi', 'brass lamp oil')
    await dialog.getByRole('button', { name: 'Add profile' }).click()
    await expect(page.locator('.tasks li', { hasText: 'Ravi' })).toBeVisible()
    await page.getByRole('button', { name: 'Sign out' }).click()

    await signIn('ravi', 'wrong one')
    await expect(page.getByRole('alert')).toContainText('do not go together')
    await signIn('Ravi', 'brass lamp oil')
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible()
    await expect(page.locator('body')).not.toContainText('Asha at home')
    await expect(page.getByRole('button', { name: 'Add a profile' })).toHaveCount(0)
    await page.getByRole('button', { name: 'Sign out' }).click()
    await signIn('+91 98765 43210', 'paper kite string')
    await expect(page.getByRole('heading', { name: 'How Asha at home looks' })).toBeVisible()
    await page.screenshot({ path: info.outputPath('profiles.png'), fullPage: true })
  } finally { server.kill() }
})
