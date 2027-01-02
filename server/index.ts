import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { readAddress } from './http.ts'
import { PLAIN_LOOK } from '../shared/look.ts'
import { fillDemoShelf } from './demo.ts'
import { buildHouse, Profiles } from './login.ts'
import { Shelf } from './shelf.ts'

const root = join(import.meta.dirname, '..')
const demo = process.argv.includes('--demo')
const port = Number(process.env.PORT) || 4321
const folder = resolve(process.env.BAHI_DATA || join(root, 'data'))

const shelf = demo ? fillDemoShelf(new Shelf(null)) : new Shelf(folder)
if (!shelf.list().length) shelf.create('My bahi', 'personal', PLAIN_LOOK)

const address = process.env.BAHI_URL && !demo ? readAddress(process.env.BAHI_URL) : null
const profiles = new Profiles(demo ? null : folder, shelf), app = buildHouse(profiles, address)
if (existsSync(join(root, 'dist'))) {
  process.chdir(root)
  app.use('/*', serveStatic({ root: './dist' }))
  app.get('/*', serveStatic({ path: './dist/index.html' }))
}

// Only this computer can connect. There is no setting to change that: the login can be off, and nothing here encrypts the traffic.
serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }, () => {
  console.log(`\n  Bahi is open at http://localhost:${port}`)
  if (address) console.log(profiles.on ? `  and at ${address.origin}` : `  ${address.origin} works after you turn on the login under Settings.`)
  console.log(demo ? '  Showing made up demo data. Nothing you change is kept.\n' : `  Your books are in ${folder}\n`)
})
