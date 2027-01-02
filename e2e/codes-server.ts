import { existsSync } from 'node:fs'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { buildHouse, Profiles } from '../server/login.ts'
import { Shelf } from '../server/shelf.ts'
import { PLAIN_LOOK } from '../shared/look.ts'

/** Bahi with a mailbox that prints its letters instead of sending them. */
const shelf = new Shelf(null)
shelf.create('My bahi', 'personal', PLAIN_LOOK)
const app = buildHouse(new Profiles(null, shelf, async (_from, letter) => { console.log(`To ${letter.to}: ${letter.text}`) }))
if (!existsSync('dist')) throw new Error('Build the front end first.')
app.use('/*', serveStatic({ root: './dist' }))
serve({ fetch: app.fetch, port: Number(process.env.PORT), hostname: '127.0.0.1' }, () => console.log('is open'))
