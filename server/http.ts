import type { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { HTTPException } from 'hono/http-exception'

const LOCAL = new Set(['127.0.0.1', 'localhost', '[::1]'])
export type Body = Record<string, unknown>

export const bad = (message: string) => new HTTPException(400, { message })

/** Reads the fields of a JSON request, refusing anything that is not an object. */
export async function readBody(c: { req: { json(): Promise<unknown> } }): Promise<Body> {
  const b = await c.req.json().catch(() => null)
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw bad('Send JSON.')
  return b as Body
}

/** Reads a required piece of text. */
export function readText(b: Body, key: string, label: string, max = 200): string {
  const v = typeof b[key] === 'string' ? b[key].trim() : ''
  if (!v || v.length > max) throw bad(`${label} is needed, up to ${max} characters.`)
  return v
}

/** A second address, such as https://bahi.example.net, that a program on this computer passes on to Bahi. It only works while `open` is true. */
export interface Outside { address: URL; open: () => boolean }

/** Reads that second address. Only HTTPS will do, because passwords and balances travel over it. */
export function readAddress(text: string): URL {
  const url = URL.canParse(text) ? new URL(text) : null
  if (!url || url.protocol !== 'https:' || url.pathname !== '/' || url.search || url.username || LOCAL.has(url.hostname)) throw new Error('BAHI_URL must be an address such as https://bahi.example.net, with https and nothing after the name.')
  return url
}

/** Keeps other websites and other computers out, and turns errors into readable JSON. */
export function protect(app: Hono, outside?: Outside | null, login?: () => boolean) {
  app.use(async (c, next) => {
    const host = c.req.header('host') ?? '', away = outside?.address.host === host.toLowerCase()
    if (away && !outside!.open()) throw new HTTPException(403, { message: 'Turn on the login first, on the computer that runs Bahi, under Settings.' })
    // A proxy can hide the outside address. What it adds gives it away, and without a login nobody may come in that way.
    if (login && !login() && ['x-forwarded-for', 'x-forwarded-host', 'forwarded'].some((h) => c.req.header(h))) throw new HTTPException(403, { message: 'Turn on the login first, on the computer that runs Bahi, under Settings.' })
    if (!away && !LOCAL.has(host.replace(/:\d+$/, ''))) throw new HTTPException(403, { message: 'Open this app from its own computer.' })
    const origin = c.req.header('origin')
    if (origin && !(away ? origin === outside!.address.origin : URL.canParse(origin) && LOCAL.has(new URL(origin).hostname))) throw new HTTPException(403, { message: 'Blocked: request came from another site.' })
    if (c.req.header('sec-fetch-site') === 'cross-site' && c.req.path.startsWith('/api')) throw new HTTPException(403, { message: 'Blocked: request came from another site.' })
    if (!['GET', 'HEAD'].includes(c.req.method) && !c.req.header('content-type')?.startsWith('application/json')) throw new HTTPException(415, { message: 'Send JSON.' })
    await next()
    c.header('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
    c.header('X-Content-Type-Options', 'nosniff')
    c.header('Referrer-Policy', 'no-referrer')
    if (c.req.path.startsWith('/api')) c.header('Cache-Control', 'no-store')
  })
  app.use('/api/*', bodyLimit({ maxSize: 30 * 1024 * 1024, onError: () => { throw bad('That file is over 30 MB.') } }))
  app.onError((error, c) => {
    if (error instanceof HTTPException) return c.json({ error: error.message }, error.status)
    if (/UNIQUE constraint/.test(error.message)) return c.json({ error: 'That name is already used.' }, 400)
    if (/FOREIGN KEY/.test(error.message)) return c.json({ error: 'That account or category no longer exists.' }, 400)
    console.error(error)
    return c.json({ error: 'Something broke in the server. The terminal has the details.' }, 500)
  })
}
