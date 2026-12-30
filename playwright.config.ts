import { defineConfig, devices } from '@playwright/test'

/** Set TEST_PORT to run several projects at once, each against its own demo server. */
const PORT = Number(process.env.TEST_PORT) || 4399

const BROWSER_PORT = PORT + 100
const demo = 'browser.spec.ts'

export default defineConfig({
  testDir: 'e2e',
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: `http://localhost:${PORT}`, trace: 'retain-on-failure', launchOptions: { executablePath: process.env.CHROME_PATH || undefined } },
  webServer: [{ command: 'node --disable-warning=ExperimentalWarning server/index.ts --demo', env: { PORT: String(PORT) }, url: `http://localhost:${PORT}`, reuseExistingServer: false },
    { command: `npx vite preview --mode browser --port ${BROWSER_PORT} --strictPort --bypass-lock`, url: `http://localhost:${BROWSER_PORT}`, reuseExistingServer: false }],
  projects: [
    { name: 'laptop', use: { ...devices['Desktop Chrome'], viewport: { width: 1360, height: 900 } }, testIgnore: demo },
    { name: 'laptop dark', use: { ...devices['Desktop Chrome'], viewport: { width: 1360, height: 900 }, colorScheme: 'dark' }, testMatch: 'screens.spec.ts' },
    { name: 'phone', use: { ...devices['Pixel 7'] }, testIgnore: demo },
    { name: 'no server', use: { ...devices['Pixel 7'], baseURL: `http://localhost:${BROWSER_PORT}` }, testMatch: demo },
  ],
})
