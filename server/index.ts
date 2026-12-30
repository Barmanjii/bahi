import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { buildApp } from './app.ts'
import { openLedger } from './db.ts'
import { fillDemo } from './demo.ts'

const root = join(import.meta.dirname, '..')
const demo = process.argv.includes('--demo')
const port = Number(process.env.PORT) || 4321
const file = process.env.BAHI_DB || join(root, 'data', 'bahi.db')

const db = openLedger(demo ? ':memory:' : file)
if (demo) fillDemo(db)
const app = buildApp(db, demo)
if (existsSync(join(root, 'dist'))) {
  process.chdir(root)
  app.use('/*', serveStatic({ root: './dist' }))
  app.get('/*', serveStatic({ path: './dist/index.html' }))
}

// Only this computer can connect. There is no setting to change that, because the app has no login.
serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }, () => {
  console.log(`\n  Bahi is open at http://localhost:${port}`)
  console.log(demo ? '  Showing made up demo data. Nothing you change is kept.\n' : `  Your ledger is ${file}\n`)
})
