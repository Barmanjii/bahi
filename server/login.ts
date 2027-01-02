import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import type { Context } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { HTTPException } from 'hono/http-exception'
import { PLAIN_LOOK } from '../shared/look.ts'
import type { Profile } from '../shared/types.ts'
import { buildServer } from './books.ts'
import { disconnect } from './gmail.ts'
import { bad, protect, readBody, readText } from './http.ts'
import type { Body } from './http.ts'
import { Shelf } from './shelf.ts'

const DAYS = 30, COOKIE = 'bahi'
/** The fewest characters a password can have. */
export const SHORTEST = 10
const SCHEMA = `
CREATE TABLE IF NOT EXISTS profiles (id TEXT PRIMARY KEY, name TEXT NOT NULL, login TEXT NOT NULL UNIQUE, password TEXT NOT NULL, owner INTEGER NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, profile TEXT NOT NULL REFERENCES profiles (id) ON DELETE CASCADE, until INTEGER NOT NULL) STRICT;`

const sha = (text: string) => createHash('sha256').update(text).digest('hex')

/** One way to write a login, so +91 98765 43210 and 9876543210 are the same, and so are Asha and asha. */
export function plainLogin(typed: string): string {
  const number = typed.replace(/[\s()-]/g, '')
  return /^\+?\d{8,15}$/.test(number) ? number.replace(/^(?:\+91|0)(?=\d{10}$)/, '') : typed.trim().toLowerCase()
}

// Each try takes 64 MB, so they wait for each other.
let queue: Promise<unknown> = Promise.resolve()
const derive = (password: string, salt: Buffer) => {
  const next = queue.then(() => new Promise<Buffer>((done, fail) => scrypt(password.normalize(), salt, 32, { N: 2 ** 16, r: 8, p: 1, maxmem: 2 ** 27 }, (e, key) => (e ? fail(e) : done(key)))))
  queue = next.catch(() => {})
  return next
}
const seal = async (password: string) => { const salt = randomBytes(16); return `${salt.toString('hex')}:${(await derive(password, salt)).toString('hex')}` }
const opens = async (password: string, sealed: string) => { const [salt, key] = sealed.split(':').map((x) => Buffer.from(x, 'hex')); return timingSafeEqual(await derive(password, salt), key) }
const NOBODY = `${'0'.repeat(32)}:${'0'.repeat(64)}`

interface Row { id: string; name: string; login: string; password: string; owner: number }

/** The profiles of one copy of Bahi. Without any, there is no login. The first one keeps the books that were already here. */
export class Profiles {
  private db: DatabaseSync | null = null
  private readonly folder: string | null
  private readonly servers = new Map<string, { shelf: Shelf; app: Hono }>()
  private readonly tries = new Map<string, { count: number; until: number }>()
  private readonly first: { shelf: Shelf; app: Hono }

  /** Without a folder everything lives in memory. `shelf` holds the books that are here without a login. */
  constructor(folder: string | null, shelf: Shelf) {
    this.folder = folder && join(folder, 'profiles')
    this.first = { shelf, app: buildServer(shelf) }
    if (this.folder && existsSync(join(this.folder, 'login.db'))) this.openDb()
  }

  private openDb(): DatabaseSync {
    if (this.db) return this.db
    if (this.folder) mkdirSync(this.folder, { recursive: true, mode: 0o700 })
    this.db = new DatabaseSync(this.folder ? join(this.folder, 'login.db') : ':memory:')
    this.db.exec(`PRAGMA foreign_keys = ON; ${SCHEMA}`)
    return this.db
  }

  private one(where: 'id' | 'login', value: string) { return this.db?.prepare(`SELECT * FROM profiles WHERE ${where} = ?`).get(value) as unknown as Row | undefined }

  /** True once someone has made the first profile. */
  get on(): boolean { return this.db !== null && this.db.prepare('SELECT 1 FROM profiles').get() !== undefined }

  list(): Profile[] { return (this.openDb().prepare('SELECT id, name, login, owner FROM profiles ORDER BY owner DESC, name').all() as unknown as Row[]).map((p) => ({ id: p.id, name: p.name, login: p.login, owner: p.owner === 1 })) }

  /** Makes a profile. The first is the owner, who can add others. */
  async add(name: string, login: string, password: string, owner: boolean): Promise<string> {
    const sealed = await seal(password), db = this.openDb()
    // Looked up after the wait, so two first profiles can never both be the owner.
    if (owner === this.on) throw bad('This was already done. Reload the page.')
    if (this.one('login', login)) throw bad('That number or name already has a profile.')
    const id = owner ? 'owner' : randomBytes(8).toString('hex')
    db.prepare('INSERT INTO profiles (id, name, login, password, owner) VALUES (?, ?, ?, ?, ?)').run(id, name, login, sealed, owner ? 1 : 0)
    return id
  }

  /** Gives the profile with this login and password. After five wrong tries each next one has to wait, up to 15 minutes. */
  async check(login: string, password: string): Promise<string | null> {
    // A short hash keeps the list small, and treats logins that exist and those that do not alike.
    const key = sha(login).slice(0, 4), now = Date.now(), seen = this.tries.get(key)
    if (seen && seen.until > now) throw new HTTPException(429, { message: `Too many wrong tries. Try again in ${Math.ceil((seen.until - now) / 60_000)} min.` })
    // Counted before the answer is known, so many tries at once do not get around it.
    const count = (seen?.count ?? 0) + 1
    this.tries.set(key, { count, until: count < 5 ? 0 : now + Math.min(15, 2 ** (count - 5)) * 60_000 })
    const p = this.one('login', login), right = await opens(password, p?.password ?? NOBODY)
    if (!p || !right) return null
    this.tries.delete(key)
    return p.id
  }

  /** Sets a new password and signs the profile out everywhere. */
  async setPassword(id: string, password: string) {
    const sealed = await seal(password)
    this.openDb().prepare('UPDATE profiles SET password = ? WHERE id = ?').run(sealed, id)
    this.openDb().prepare('DELETE FROM sessions WHERE profile = ?').run(id)
  }

  /** Starts a session and gives its secret. Only a hash of it is stored. */
  signIn(id: string): string {
    const token = randomBytes(32).toString('base64url'), db = this.openDb()
    db.prepare('DELETE FROM sessions WHERE until < ?').run(Date.now())
    db.prepare('INSERT INTO sessions (token, profile, until) VALUES (?, ?, ?)').run(sha(token), id, Date.now() + DAYS * 86_400_000)
    return token
  }

  signOut(token: string) { this.db?.prepare('DELETE FROM sessions WHERE token = ?').run(sha(token)) }

  who(token: string | undefined): Profile | null {
    const p = token && this.db?.prepare('SELECT p.* FROM sessions s JOIN profiles p ON p.id = s.profile WHERE s.token = ? AND s.until > ?').get(sha(token), Date.now()) as unknown as Row | undefined
    return p ? { id: p.id, name: p.name, login: p.login, owner: p.owner === 1 } : null
  }

  private folderOf = (id: string) => this.folder && join(this.folder, id)

  /** The books of one profile, and nobody else's. */
  serverOf(profile: Profile | null): Hono {
    if (!profile || profile.owner) return this.first.app
    let server = this.servers.get(profile.id)
    if (!server) {
      const shelf = new Shelf(this.folderOf(profile.id))
      if (!shelf.list().length) shelf.create('My bahi', 'personal', PLAIN_LOOK)
      this.servers.set(profile.id, server = { shelf, app: buildServer(shelf) })
    }
    return server.app
  }

  /** Removes a profile and all of its books for good. */
  async remove(profile: Profile) {
    this.serverOf(profile)
    const { shelf } = this.servers.get(profile.id)!
    for (const book of shelf.list()) { await disconnect(shelf.get(book.id)!.db); shelf.remove(book.id) }
    this.servers.delete(profile.id)
    this.openDb().prepare('DELETE FROM profiles WHERE id = ?').run(profile.id)
    const folder = this.folderOf(profile.id)
    if (folder) rmSync(folder, { recursive: true, force: true })
  }

  /** Takes the login away. Only possible while the owner is the only profile. */
  turnOff() { this.openDb().exec('DELETE FROM profiles') }
}

const readPassword = (b: Body, key = 'password') => {
  const password = typeof b[key] === 'string' ? b[key] : ''
  if (password.length < SHORTEST || password.length > 200) throw bad('A password needs at least 10 characters. A few words together work well.')
  return password
}
const readLogin = (b: Body) => {
  const login = plainLogin(readText(b, 'login', 'A phone number or name to sign in with', 40))
  if (login.length < 3) throw bad('The name to sign in with needs at least 3 characters.')
  return login
}

/** The whole server: signing in, the profiles, and the books of whoever is signed in. `address` is where it can be reached from other devices once the login is on. */
export function buildHouse(profiles: Profiles, address: URL | null = null): Hono {
  const app = new Hono()
  const on = () => profiles.on, away = (c: Context) => address !== null && c.req.header('host')?.toLowerCase() === address.host
  protect(app, address && { address, open: on }, on)
  const me = (c: Context) => profiles.who(getCookie(c, COOKIE))
  const signedIn = (c: Context) => { const p = me(c); if (!p) throw new HTTPException(401, { message: 'Sign in first.' }); return p }
  const owner = (c: Context) => { const p = signedIn(c); if (!p.owner) throw new HTTPException(403, { message: 'Only the owner can do this.' }); return p }
  const welcome = (c: Context, id: string) => setCookie(c, COOKIE, profiles.signIn(id), { path: '/', secure: away(c), httpOnly: true, sameSite: 'Lax', maxAge: DAYS * 86_400 })
  const other = (c: Context) => {
    const p = profiles.list().find((x) => x.id === c.req.param('id') && !x.owner)
    if (!p) throw new HTTPException(404, { message: 'That profile is no longer here. Reload the page.' })
    return p
  }

  app.get('/api/login', (c) => c.json({ on: profiles.on, me: me(c) }))
  app.post('/api/login', async (c) => {
    const b = await readBody(c), id = await profiles.check(plainLogin(readText(b, 'login', 'Your number or name', 40)), typeof b.password === 'string' ? b.password.slice(0, 200) : '')
    if (!id) throw new HTTPException(400, { message: 'That number or name and password do not go together.' })
    welcome(c, id)
    return c.json({ ok: true })
  })
  app.delete('/api/login', (c) => {
    const token = getCookie(c, COOKIE)
    if (token) profiles.signOut(token)
    deleteCookie(c, COOKIE, { path: '/' })
    return c.json({ ok: true })
  })
  app.put('/api/login/password', async (c) => {
    const p = signedIn(c), b = await readBody(c), fresh = readPassword(b)
    if (await profiles.check(p.login, String(b.old ?? '')) !== p.id) throw bad('The password you use now is not right.')
    await profiles.setPassword(p.id, fresh)
    welcome(c, p.id)
    return c.json({ ok: true })
  })
  app.post('/api/login/off', async (c) => {
    const p = owner(c), b = await readBody(c)
    if (profiles.list().length > 1) throw bad('Delete the other profiles first.')
    if (await profiles.check(p.login, String(b.old ?? '')) !== p.id) throw bad('The password is not right.')
    profiles.turnOff()
    deleteCookie(c, COOKIE, { path: '/' })
    return c.json({ ok: true })
  })

  app.get('/api/profiles', (c) => { owner(c); return c.json(profiles.list()) })
  app.post('/api/profiles', async (c) => {
    const first = !profiles.on
    if (!first) owner(c)
    const b = await readBody(c), id = await profiles.add(readText(b, 'name', 'A name', 40), readLogin(b), readPassword(b), first)
    if (first) welcome(c, id)
    return c.json({ ok: true })
  })
  app.put('/api/profiles/:id/password', async (c) => {
    owner(c)
    await profiles.setPassword(other(c).id, readPassword(await readBody(c)))
    return c.json({ ok: true })
  })
  app.delete('/api/profiles/:id', async (c) => {
    owner(c)
    const p = other(c)
    if ((await readBody(c)).confirm !== p.name) throw bad('Type the name of the profile to confirm.')
    await profiles.remove(p)
    return c.json({ ok: true })
  })

  // Google comes back to 127.0.0.1, where the cookie of localhost is not sent. The one time code in the address says whose books it is for.
  app.get('/gmail', (c) => profiles.serverOf(null).fetch(c.req.raw, c.env))
  // Everything else belongs to one profile's books.
  app.all('/api/*', (c) => {
    const server = profiles.serverOf(profiles.on ? signedIn(c) : null)
    if (!away(c)) return server.fetch(c.req.raw, c.env)
    // Google only sends people back to the computer that runs Bahi.
    if (c.req.path.endsWith('/gmail/connect')) throw bad('Connect Gmail on the computer that runs Bahi. Its mails then show here too.')
    // The address was checked above. The books only know this computer.
    const headers = new Headers(c.req.raw.headers)
    headers.set('host', 'localhost')
    headers.delete('origin')
    return server.fetch(new Request(c.req.raw, { headers }), c.env)
  })
  return app
}
