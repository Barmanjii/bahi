import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { Context } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { HTTPException } from 'hono/http-exception'
import { PLAIN_LOOK } from '../shared/look.ts'
import type { Profile } from '../shared/types.ts'
import { buildServer } from './books.ts'
import { keepPrivate } from './db.ts'
import { disconnectAll, readKey, setKey } from './gmail.ts'
import { bad, protect, readBody, readText } from './http.ts'
import type { Body } from './http.ts'
import { isEmail, sendByGmail } from './post.ts'
import type { Send, Sender } from './post.ts'
import { Shelf } from './shelf.ts'

/** A login ends after 30 days, or sooner when it was not used for 7. */
const DAYS = 30, IDLE_DAYS = 7, COOKIE = 'bahi', HOUR = 3_600_000
/** Marks a browser that signed in before. It opens nothing by itself. */
const KNOWN = 'bahi-known', KNOWN_DAYS = 365
/** How many passwords from browsers nobody knows can wait to be checked. */
const WAITING = 10
/** How long a code from an email works. */
const CODE_MINUTES = 10
/** The fewest characters a password can have. */
export const SHORTEST = 10
const SCHEMA = `
CREATE TABLE IF NOT EXISTS profiles (id TEXT PRIMARY KEY, name TEXT NOT NULL, login TEXT NOT NULL UNIQUE, password TEXT NOT NULL, owner INTEGER NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, profile TEXT NOT NULL REFERENCES profiles (id) ON DELETE CASCADE, until INTEGER NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS devices (token TEXT PRIMARY KEY, profile TEXT NOT NULL REFERENCES profiles (id) ON DELETE CASCADE, until INTEGER NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS sender (one INTEGER PRIMARY KEY CHECK (one = 1), email TEXT NOT NULL, password TEXT NOT NULL) STRICT;`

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

interface Row { id: string; name: string; login: string; password: string; owner: number; email: string | null }
const open = (p: Row): Profile => ({ id: p.id, name: p.name, login: p.login, owner: p.owner === 1, email: p.email })

/** The profiles of one copy of Bahi. Without any, there is no login. The first one keeps the books that were already here. */
export class Profiles {
  private db: DatabaseSync | null = null
  private readonly folder: string | null
  private readonly keyFile: string | null
  private readonly servers = new Map<string, { shelf: Shelf; app: Hono }>()
  private readonly tries = new Map<string, { count: number; until: number }>()
  private strangers = 0
  private readonly codes = new Map<string, { id: string | null; code: string; left: number; until: number }>()
  private readonly asked = new Map<string, number[]>()
  private readonly send: Send
  private readonly first: { shelf: Shelf; app: Hono }

  /** Without a folder everything lives in memory. `shelf` holds the books that are here without a login. */
  constructor(folder: string | null, shelf: Shelf, send: Send = sendByGmail) {
    this.send = send
    this.folder = folder && join(folder, 'profiles')
    this.keyFile = folder && join(folder, 'google.json')
    setKey(null)
    // Without a key that can be read, Bahi still opens and asks for it again.
    if (this.keyFile && existsSync(this.keyFile)) { try { setKey(readKey(readFileSync(this.keyFile, 'utf8'))) } catch { console.error(`${this.keyFile} could not be read. Choose the key file again under Connect Gmail.`) } }
    this.first = { shelf, app: buildServer(shelf) }
    if (this.folder && existsSync(join(this.folder, 'login.db'))) this.openDb()
  }

  private openDb(): DatabaseSync {
    if (this.db) return this.db
    if (this.folder) mkdirSync(this.folder, { recursive: true, mode: 0o700 })
    const path = this.folder ? join(this.folder, 'login.db') : ':memory:'
    this.db = new DatabaseSync(path)
    keepPrivate(path)
    // An app password that was taken out must not stay behind in the file.
    this.db.exec(`PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON; ${SCHEMA}`)
    // Logins made before codes could be emailed have no address.
    if (!this.db.prepare("SELECT 1 FROM pragma_table_info('profiles') WHERE name = 'email'").get()) this.db.exec('ALTER TABLE profiles ADD COLUMN email TEXT')
    // Nor do older sessions say when they were last used. They count from when they began.
    if (!this.db.prepare("SELECT 1 FROM pragma_table_info('sessions') WHERE name = 'seen'").get()) this.db.exec(`ALTER TABLE sessions ADD COLUMN seen INTEGER; UPDATE sessions SET seen = until - ${DAYS * 86_400_000}`)
    return this.db
  }

  private one(where: 'id' | 'login', value: string) { return this.db?.prepare(`SELECT * FROM profiles WHERE ${where} = ?`).get(value) as unknown as Row | undefined }

  /** True once someone has made the first profile. */
  get on(): boolean { return this.db !== null && this.db.prepare('SELECT 1 FROM profiles').get() !== undefined }

  list(): Profile[] { return (this.openDb().prepare('SELECT * FROM profiles ORDER BY owner DESC, name').all() as unknown as Row[]).map(open) }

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

  /**
   * Gives the profile with this login and password. After five wrong tries each next one has to wait, up to 15 minutes. `own` counts the tries
   * of someone who was signed in before by themselves, so a stranger who types the same login cannot keep them out.
   */
  async check(login: string, password: string, own?: string | null): Promise<string | null> {
    // A short hash keeps the list small, and treats logins that exist and those that do not alike.
    const key = own ?? sha(login).slice(0, 4), now = Date.now(), seen = this.tries.get(key)
    if (seen && seen.until > now) throw new HTTPException(429, { message: `Too many wrong tries. Try again in ${Math.ceil((seen.until - now) / 60_000)} min.` })
    if (!own && this.strangers >= WAITING) throw new HTTPException(429, { message: 'Too many people are signing in at once. Try again in a minute.' })
    // Counted before the answer is known, so many tries at once do not get around it.
    const count = (seen?.count ?? 0) + 1
    this.tries.set(key, { count, until: count < 5 ? 0 : now + Math.min(15, 2 ** (count - 5)) * 60_000 })
    const p = this.one('login', login)
    if (!own) this.strangers++
    let right = false
    try { right = await opens(password, p?.password ?? NOBODY) } finally { if (!own) this.strangers-- }
    if (!p || !right) return null
    this.tries.delete(key)
    return p.id
  }

  /** Remembers a browser that signed in, and gives the secret it keeps for that. Only a hash of it is stored. */
  know(id: string): string {
    const token = randomBytes(32).toString('base64url'), db = this.openDb()
    db.prepare('DELETE FROM devices WHERE until < ?').run(Date.now())
    db.prepare('INSERT INTO devices (token, profile, until) VALUES (?, ?, ?)').run(sha(token), id, Date.now() + KNOWN_DAYS * 86_400_000)
    return token
  }

  /** What to count the tries of a browser under, when it signed in with this login before. */
  knows(login: string, token: string | undefined): string | null {
    const found = token && this.db?.prepare('SELECT 1 FROM devices d JOIN profiles p ON p.id = d.profile WHERE d.token = ? AND d.until > ? AND p.login = ?').get(sha(token), Date.now(), login)
    return found ? `device ${sha(token)}` : null
  }

  /** Sets a new password and signs the profile out everywhere. */
  async setPassword(id: string, password: string) {
    const sealed = await seal(password)
    this.openDb().prepare('UPDATE profiles SET password = ? WHERE id = ?').run(sealed, id)
    for (const table of ['sessions', 'devices']) this.openDb().prepare(`DELETE FROM ${table} WHERE profile = ?`).run(id)
    this.dropCodes(id)
  }

  /** Starts a session and gives its secret. Only a hash of it is stored. */
  signIn(id: string): string {
    const token = randomBytes(32).toString('base64url'), db = this.openDb()
    const now = Date.now()
    db.prepare('DELETE FROM sessions WHERE until < ? OR seen < ?').run(now, now - IDLE_DAYS * 86_400_000)
    db.prepare('INSERT INTO sessions (token, profile, until, seen) VALUES (?, ?, ?, ?)').run(sha(token), id, now + DAYS * 86_400_000, now)
    return token
  }

  signOut(token: string) { this.db?.prepare('DELETE FROM sessions WHERE token = ?').run(sha(token)) }

  who(token: string | undefined): Profile | null {
    const now = Date.now()
    const p = token && this.db?.prepare('SELECT p.*, s.seen FROM sessions s JOIN profiles p ON p.id = s.profile WHERE s.token = ? AND s.until > ? AND s.seen > ?').get(sha(token), now, now - IDLE_DAYS * 86_400_000) as unknown as (Row & { seen: number }) | undefined
    if (!p) return null
    // Once an hour is enough, so that reading a page does not write to the disk each time.
    if (p.seen < now - HOUR) this.db!.prepare('UPDATE sessions SET seen = ? WHERE token = ?').run(now, sha(token!))
    return open(p)
  }

  /** Keeps the Google key from a file that Google made, so that connecting Gmail is one button for everyone here. */
  saveKey(file: string) {
    const key = readKey(file)
    if (this.keyFile) {
      // Written beside it first, so that a full disk cannot leave half a key.
      writeFileSync(`${this.keyFile}.new`, JSON.stringify({ installed: { client_id: key.id, client_secret: key.secret } }), { mode: 0o600 })
      renameSync(`${this.keyFile}.new`, this.keyFile)
    }
    setKey(key)
  }

  private sender() { return this.db?.prepare('SELECT email, password FROM sender').get() as unknown as Sender | undefined }

  /** True when a mailbox is set up to send codes from. */
  get canSend(): boolean { return this.sender() !== undefined }

  /** Sets the address a profile gets its codes at. */
  setEmail(id: string, email: string | null) { this.openDb().prepare('UPDATE profiles SET email = ? WHERE id = ?').run(email, id); this.dropCodes(id) }

  private dropCodes(id: string) { for (const [ticket, c] of this.codes) if (c.id === id) this.codes.delete(ticket) }

  /** Sets the mailbox codes are sent from, once a first email from it went out. Without one, no codes are sent. */
  async setSender(from: Sender | null) {
    if (from) {
      try { await this.send(from, { to: from.email, subject: 'Bahi can send codes now', text: 'Codes to sign in to Bahi will come from this address.\n' }) }
      catch (e) { if (e instanceof HTTPException) throw e; console.error(e); throw bad('Could not send an email through Google. Check your internet connection and try again.') }
    }
    this.openDb().exec('DELETE FROM sender')
    if (from) this.openDb().prepare('INSERT INTO sender (one, email, password) VALUES (1, ?, ?)').run(from.email, from.password)
    else this.codes.clear()
  }

  /** Emails a code to the profile with this login. Gives a secret that goes with the code, also when there is no such profile, so nobody learns which logins exist. */
  sendCode(login: string): string {
    const from = this.sender(), now = Date.now(), key = sha(login).slice(0, 4)
    if (!from) throw bad('This Bahi does not send codes. Sign in with your password.')
    const times = (this.asked.get(key) ?? []).filter((t) => t > now - HOUR)
    if (times.length >= 5) throw new HTTPException(429, { message: 'That is five codes in an hour. Try again later, or sign in with your password.' })
    if (now - (times.at(-1) ?? 0) < 60_000) throw new HTTPException(429, { message: 'A code was just asked for. Wait a minute before asking for another.' })
    this.asked.set(key, [...times, now])
    for (const [k, c] of this.codes) if (c.until < now) this.codes.delete(k)
    const p = this.one('login', login), code = String(randomInt(100_000_000)).padStart(8, '0'), ticket = randomBytes(24).toString('base64url')
    this.codes.set(ticket, { id: p?.email ? p.id : null, code: sha(ticket + code), left: 5, until: now + CODE_MINUTES * 60_000 })
    // Not waited for, because the time it takes would tell that the login exists.
    if (p?.email) this.send(from, { to: p.email, subject: 'Your code for Bahi', text: `${code} is your code to sign in to Bahi. It works once, for ${CODE_MINUTES} minutes.\n\nIf you did not ask for it, someone else typed your login. They cannot get in without this code, so do not share it.\n` }).catch((e: Error) => console.error(`A code could not be emailed. ${e.message}`))
    return ticket
  }

  /** Gives the profile a code belongs to. A code works once, and is gone after five wrong tries. */
  useCode(ticket: string, code: string): string | null {
    const c = this.codes.get(ticket)
    if (!c || c.until < Date.now()) return null
    const right = timingSafeEqual(Buffer.from(sha(ticket + code)), Buffer.from(c.code)) && c.id !== null
    if (right || --c.left === 0) this.codes.delete(ticket)
    // The profile can be gone by now.
    return right ? this.one('id', c.id!)?.id ?? null : null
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
    for (const book of shelf.list()) { await disconnectAll(shelf.get(book.id)!.db); shelf.remove(book.id) }
    this.servers.delete(profile.id)
    this.openDb().prepare('DELETE FROM profiles WHERE id = ?').run(profile.id)
    const folder = this.folderOf(profile.id)
    if (folder) rmSync(folder, { recursive: true, force: true })
  }

  /** Takes the login away. Only possible while the owner is the only profile. */
  turnOff() { this.openDb().exec('DELETE FROM profiles; DELETE FROM sender'); this.codes.clear() }
}

const readPassword = (b: Body, key = 'password') => {
  const password = typeof b[key] === 'string' ? b[key] : ''
  if (password.length < SHORTEST || password.length > 200) throw bad('A password needs at least 10 characters. A few words together work well.')
  return password
}
const readEmail = (b: Body) => {
  const email = readText(b, 'email', 'An email address', 100)
  if (!isEmail(email)) throw bad('That is not an email address.')
  return email
}
const readLogin = (b: Body) => {
  const login = plainLogin(readText(b, 'login', 'A phone number or name to sign in with', 40))
  if (login.length < 3) throw bad('The name to sign in with needs at least 3 characters.')
  return login
}

/** The whole server: signing in, the profiles, and the books of whoever is signed in. `address` is where it can be reached from other devices once the login is on. */
export function buildHouse(profiles: Profiles, address: URL | null = null): Hono {
  const app = new Hono()
  // Nobody needs to send much before they are signed in.
  const little = bodyLimit({ maxSize: 20_000, onError: () => { throw new HTTPException(413, { message: 'Sign in first.' }) } })
  app.use('/api/*', (c, next) => (profiles.on && !me(c) ? little(c, next) : next()))
  const on = () => profiles.on, away = (c: Context) => address !== null && c.req.header('host')?.toLowerCase() === address.host
  protect(app, address && { address, open: on }, on)
  const me = (c: Context) => profiles.who(getCookie(c, COOKIE))
  const signedIn = (c: Context) => { const p = me(c); if (!p) throw new HTTPException(401, { message: 'Sign in first.' }); return p }
  const owner = (c: Context) => { const p = signedIn(c); if (!p.owner) throw new HTTPException(403, { message: 'Only the owner can do this.' }); return p }
  const welcome = (c: Context, id: string) => {
    const { login } = profiles.list().find((p) => p.id === id)!
    const keep = { path: '/', secure: away(c), httpOnly: true }
    setCookie(c, COOKIE, profiles.signIn(id), { ...keep, sameSite: 'Lax', maxAge: DAYS * 86_400 })
    if (!profiles.knows(login, getCookie(c, KNOWN))) setCookie(c, KNOWN, profiles.know(id), { ...keep, sameSite: 'Strict', maxAge: KNOWN_DAYS * 86_400 })
  }
  /** For changes that could hand a login to somebody else: whoever asks must know the password too. */
  const sure = async (p: Profile, b: Body) => { if (await profiles.check(p.login, String(b.old ?? ''), `profile ${p.id}`) !== p.id) throw bad('The password you use now is not right.') }
  const other = (c: Context) => {
    const p = profiles.list().find((x) => x.id === c.req.param('id') && !x.owner)
    if (!p) throw new HTTPException(404, { message: 'That profile is no longer here. Reload the page.' })
    return p
  }

  app.get('/api/login', (c) => c.json({ on: profiles.on, codes: profiles.canSend, me: me(c) }))
  app.post('/api/login', async (c) => {
    const b = await readBody(c), login = plainLogin(readText(b, 'login', 'Your number or name', 40))
    const id = await profiles.check(login, typeof b.password === 'string' ? b.password.slice(0, 200) : '', profiles.knows(login, getCookie(c, KNOWN)))
    if (!id) throw new HTTPException(400, { message: 'That number or name and password do not go together.' })
    welcome(c, id)
    return c.json({ ok: true })
  })
  app.post('/api/login/code', async (c) => c.json({ ticket: profiles.sendCode(plainLogin(readText(await readBody(c), 'login', 'Your number or name', 40))) }))
  app.post('/api/login/code/check', async (c) => {
    // A new password is read first, so one that is too short does not use up the code.
    const b = await readBody(c), fresh = b.password ? readPassword(b) : null
    const id = profiles.useCode(String(b.ticket ?? ''), String(b.code ?? '').replace(/\s/g, ''))
    if (!id) throw bad('That code is wrong or too old. Check it, or ask for a new one.')
    if (fresh) await profiles.setPassword(id, fresh)
    welcome(c, id)
    return c.json({ ok: true })
  })
  app.put('/api/login/email', async (c) => {
    const p = signedIn(c), b = await readBody(c), email = b.email ? readEmail(b) : null
    await sure(p, b)
    profiles.setEmail(p.id, email)
    return c.json({ ok: true })
  })
  app.put('/api/login/sender', async (c) => {
    const p = owner(c), b = await readBody(c), email = readEmail(b), password = readText(b, 'app_password', 'The app password', 40).replace(/\s/g, '')
    await sure(p, b)
    await profiles.setSender({ email, password })
    if (!p.email) profiles.setEmail(p.id, email)
    return c.json({ ok: true })
  })
  app.delete('/api/login/sender', async (c) => { owner(c); await profiles.setSender(null); return c.json({ ok: true }) })
  app.delete('/api/login', (c) => {
    const token = getCookie(c, COOKIE)
    if (token) profiles.signOut(token)
    deleteCookie(c, COOKIE, { path: '/' })
    return c.json({ ok: true })
  })
  app.put('/api/login/password', async (c) => {
    const p = signedIn(c), b = await readBody(c), fresh = readPassword(b)
    await sure(p, b)
    await profiles.setPassword(p.id, fresh)
    welcome(c, p.id)
    return c.json({ ok: true })
  })
  app.post('/api/login/off', async (c) => {
    const p = owner(c), b = await readBody(c)
    if (profiles.list().length > 1) throw bad('Delete the other profiles first.')
    await sure(p, b)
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

  app.put('/api/google_key', async (c) => {
    if (profiles.on) owner(c)
    profiles.saveKey(readText(await readBody(c), 'file', 'The key file from Google', 5000))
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
