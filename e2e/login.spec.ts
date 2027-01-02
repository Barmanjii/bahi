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

test('a code from an email signs in, and sets a new password', async ({ page }, info) => {
  const port = Number(new URL(info.project.use.baseURL!).port) + 60
  const server = spawn('node', ['--disable-warning=ExperimentalWarning', 'e2e/codes-server.ts'], { env: { ...process.env, PORT: String(port) } })
  let printed = ''
  server.stdout.on('data', (d) => { printed += String(d) })
  try {
    await expect.poll(() => printed).toContain('is open')
    const dialog = page.getByRole('dialog')
    await page.goto(`http://localhost:${port}/#/settings`)
    await page.getByRole('button', { name: 'Turn on the login' }).click()
    await dialog.getByLabel('Your name').fill('Asha')
    await dialog.getByLabel(/to sign in with/).fill('asha')
    await dialog.getByLabel('Password', { exact: false }).first().fill('paper kite string')
    await dialog.getByLabel('Password again').fill('paper kite string')
    await dialog.getByRole('button', { name: 'Turn on' }).click()
    await page.getByRole('button', { name: 'Set up' }).click()
    await dialog.getByLabel('Gmail address').fill('asha@example.com')
    await dialog.getByLabel('App password from Google').fill('abcd efgh ijkl mnop')
    await dialog.getByLabel('Your Bahi password').fill('paper kite string')
    await page.screenshot({ path: info.outputPath('sender.png') })
    await dialog.getByRole('button', { name: 'Send a test and save' }).click()
    await expect(page.getByText('Go to asha@example.com')).toBeVisible()
    await page.screenshot({ path: info.outputPath('profiles.png'), fullPage: true })
    await page.getByRole('button', { name: 'Sign out' }).click()

    await page.getByLabel('Phone number or name').fill('asha')
    await page.getByRole('button', { name: 'Email me a code instead' }).click()
    await expect(page.getByRole('status').filter({ hasText: 'on its way' })).toBeVisible()
    await expect.poll(() => printed).toMatch(/\d{8} is your code/)
    const code = printed.match(/(\d{8}) is your code/)![1], box = page.getByLabel('Code from the email')
    await expect(box).toBeFocused()
    await box.fill(code === '11111111' ? '22222222' : '11111111')
    await page.getByRole('button', { name: 'Sign in' }).click()
    await expect(page.getByRole('alert')).toContainText('wrong or too old')
    await page.screenshot({ path: info.outputPath('code.png') })
    await box.fill(code)
    await page.getByLabel('New password (optional)').fill('brass lamp oil')
    await page.getByRole('button', { name: 'Sign in' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible()
    await page.getByRole('button', { name: 'Sign out' }).click()
    await page.getByLabel('Phone number or name').fill('asha')
    await page.getByLabel('Password').fill('brass lamp oil')
    await page.getByRole('button', { name: 'Sign in' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible()
  } finally { server.kill() }
})

test('Google is set up once with its file, and then connecting is one button', async ({ page }, info) => {
  const port = Number(new URL(info.project.use.baseURL!).port) + 70, url = `http://localhost:${port}`
  const server = spawn('node', ['--disable-warning=ExperimentalWarning', 'server/index.ts'], { env: { ...process.env, PORT: String(port), BAHI_DATA: mkdtempSync(join(tmpdir(), 'bahi-')) } })
  let asked = ''
  // The test never reaches Google.
  await page.route('https://accounts.google.com/**', (r) => { asked = r.request().url(); return r.fulfill({ body: 'Google', contentType: 'text/html' }) })
  try {
    await new Promise<void>((ready) => server.stdout.on('data', (d) => { if (String(d).includes('is open')) ready() }))
    const dialog = page.getByRole('dialog'), file = (text: string) => dialog.locator('input[type=file]').setInputFiles({ name: 'client_secret.json', mimeType: 'application/json', buffer: Buffer.from(text) })
    await page.goto(`${url}/#/settings`)
    await page.getByRole('button', { name: 'Connect Gmail' }).click()
    await expect(dialog.getByRole('heading', { name: 'Set up Google once' })).toBeVisible()
    await page.waitForTimeout(500)
    await page.screenshot({ path: info.outputPath('key.png') })
    await file('{"web":{}}')
    await expect(dialog.getByRole('alert')).toContainText('Desktop app')
    await file(JSON.stringify({ installed: { client_id: '1-a.apps.googleusercontent.com', client_secret: 'made-up' } }))
    const go = dialog.getByRole('button', { name: 'Continue with Google' })
    await expect(go).toBeVisible()
    await page.waitForTimeout(500)
    await page.screenshot({ path: info.outputPath('connect.png') })
    await page.reload()
    await page.getByRole('button', { name: 'Connect Gmail' }).click()
    await go.click()
    await expect.poll(() => asked).toContain('client_id=1-a.apps.googleusercontent.com')
  } finally { server.kill() }
})
