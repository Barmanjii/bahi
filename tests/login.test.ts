import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { createServer, connect } from 'node:net'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { PLAIN_LOOK } from '../shared/look.ts'
import { buildHouse, plainLogin, Profiles } from '../server/login.ts'
import { readAddress } from '../server/http.ts'
import { isEmail, speak } from '../server/post.ts'
import type { Letter, Send } from '../server/post.ts'
import { Shelf } from '../server/shelf.ts'

const PASS = 'paper kite string', OTHER = 'brass lamp oil'

/** A house with one book, and a browser that keeps its cookie. */
function fresh(folder: string | null = null, send?: Send) {
  const shelf = new Shelf(folder)
  if (!shelf.list().length) shelf.create('First book', 'personal', PLAIN_LOOK)
  const app = buildHouse(new Profiles(folder, shelf, send))
  const browser = () => {
    const jar = new Map<string, string>()
    let raw = ''
    const cookies = () => [...jar].map(([name, value]) => `${name}=${value}`).join('; ')
    const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
      const r = await app.request(`http://localhost/api/${path}`, { method, headers: { host: 'localhost:4321', 'content-type': 'application/json', cookie: cookies(), ...headers }, body: body ? JSON.stringify(body) : undefined })
      for (const set of r.headers.getSetCookie()) {
        const [, name, value] = set.match(/^([^=]+)=([^;]*)/)!
        if (name === 'bahi') raw = set
        if (value) jar.set(name, value)
        else jar.delete(name)
      }
      return { status: r.status, json: await r.json() as any }
    }
    return { call, cookie: cookies, raw: () => raw }
  }
  return browser
}

test('a login is written one way', () => {
  for (const typed of ['98765 43210', '+91 98765-43210', '098765 43210']) assert.equal(plainLogin(typed), '9876543210')
  assert.deepEqual([plainLogin(' Asha '), plainLogin('+44 20 7946 0000')], ['asha', '+442079460000'])
})

test('without a profile there is no login, and the first one keeps the books that were there', async () => {
  const browser = fresh(), me = browser(), stranger = browser()
  assert.deepEqual((await me.call('GET', 'login')).json, { on: false, codes: false, me: null })
  assert.equal((await me.call('GET', 'books')).json[0].name, 'First book')
  assert.equal((await me.call('POST', 'profiles', { name: 'Asha', login: '98765 43210', password: 'short' })).status, 400)
  assert.equal((await me.call('POST', 'profiles', { name: 'Asha', login: '98765 43210', password: PASS })).status, 200)
  assert.match(me.raw(), /HttpOnly/)
  assert.match(me.raw(), /SameSite=Lax/)
  const now = (await me.call('GET', 'login')).json
  assert.deepEqual([now.on, now.me.name, now.me.owner], [true, 'Asha', true])
  assert.deepEqual(Object.keys(now.me).sort(), ['email', 'id', 'login', 'name', 'owner'])
  assert.equal((await me.call('GET', 'books')).json[0].name, 'First book')

  for (const [method, path] of [['GET', 'books'], ['POST', 'books'], ['GET', 'profiles'], ['POST', 'profiles'], ['GET', 'book/first-book/export'], ['POST', 'book/first-book/delete_everything'], ['PUT', 'login/password'], ['POST', 'login/off'], ['GET', 'nothing']]) {
    assert.equal((await stranger.call(method, path, method === 'GET' ? undefined : { name: 'X', login: 'xxx', password: PASS })).status, 401, path)
  }
  assert.equal((await stranger.call('GET', 'books', undefined, { cookie: 'bahi=invented' })).status, 401)
})

test('each profile sees only its own books, and only the owner manages profiles', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'bahi-')), browser = fresh(folder), owner = browser(), ravi = browser()
  await owner.call('POST', 'profiles', { name: 'Asha', login: 'asha', password: PASS })
  assert.equal((await owner.call('POST', 'profiles', { name: 'Ravi', login: 'ravi', password: OTHER })).status, 200)
  assert.equal((await owner.call('POST', 'profiles', { name: 'Ravi again', login: 'RAVI', password: OTHER })).status, 400)
  assert.equal((await ravi.call('POST', 'login', { login: 'Ravi', password: OTHER })).status, 200)
  assert.deepEqual((await ravi.call('GET', 'books')).json.map((b: any) => b.name), ['My bahi'])
  assert.equal((await ravi.call('GET', 'book/first-book/export')).status, 404)
  await ravi.call('POST', 'books', { name: 'Secret', template: 'blank', look: PLAIN_LOOK })
  assert.equal((await owner.call('GET', 'book/secret/export')).status, 404)
  const id = (await owner.call('GET', 'profiles')).json[1].id
  for (const [method, path, body] of [['GET', 'profiles'], ['POST', 'profiles', { name: 'X', login: 'xxx', password: PASS }], ['PUT', `profiles/${id}/password`, { password: PASS }], ['DELETE', `profiles/${id}`, { confirm: 'Ravi' }], ['POST', 'login/off', { old: OTHER }]] as const) assert.equal((await ravi.call(method, path, body)).status, 403, path)

  // The owner cannot be deleted or reset this way, and a deleted profile is signed out with its books gone.
  const mina = browser()
  await owner.call('POST', 'profiles', { name: 'Mina', login: 'mina', password: OTHER })
  await mina.call('POST', 'login', { login: 'mina', password: OTHER })
  assert.equal((await mina.call('GET', 'books')).status, 200)
  const gone = (await owner.call('GET', 'profiles')).json.find((p: any) => p.name === 'Mina').id
  assert.equal((await owner.call('DELETE', 'profiles/owner', { confirm: 'Asha' })).status, 404)
  assert.equal((await owner.call('POST', 'login/off', { old: PASS })).status, 400)
  assert.equal((await owner.call('DELETE', `profiles/${gone}`, { confirm: 'Min' })).status, 400)
  assert.equal((await owner.call('DELETE', `profiles/${gone}`, { confirm: 'Mina' })).status, 200)
  assert.equal((await mina.call('GET', 'books')).status, 401)
  assert.ok(!existsSync(join(folder, 'profiles', gone)))
  assert.ok(existsSync(join(folder, 'profiles', id)))
  assert.ok(readdirSync(folder).includes('first-book.db'))

  // Nothing readable is stored, and the login is still there after a restart.
  const file = readFileSync(join(folder, 'profiles', 'login.db'), 'latin1')
  for (const secret of [PASS, OTHER, ravi.cookie().slice(5)]) assert.ok(!file.includes(secret))
  const again = fresh(folder)()
  assert.equal((await again.call('GET', 'books')).status, 401)
  await again.call('POST', 'login', { login: 'ravi', password: OTHER })
  assert.deepEqual((await again.call('GET', 'books')).json.map((b: any) => b.name), ['My bahi', 'Secret'])
})

test('the login can be turned off while the owner is alone', async () => {
  const browser = fresh(), me = browser()
  await me.call('POST', 'profiles', { name: 'Asha', login: 'asha', password: PASS })
  assert.equal((await me.call('POST', 'login/off', { old: 'not this one' })).status, 400)
  assert.equal((await me.call('POST', 'login/off', { old: PASS })).status, 200)
  assert.equal((await browser().call('GET', 'books')).json[0].name, 'First book')
})

test('a new password or signing out ends the other sessions', async () => {
  const browser = fresh(), laptop = browser(), phone = browser()
  await laptop.call('POST', 'profiles', { name: 'Asha', login: 'asha', password: PASS })
  await phone.call('POST', 'login', { login: 'asha', password: PASS })
  assert.equal((await laptop.call('PUT', 'login/password', { old: 'not this one', password: OTHER })).status, 400)
  assert.equal((await laptop.call('PUT', 'login/password', { old: PASS, password: OTHER })).status, 200)
  assert.deepEqual([(await laptop.call('GET', 'books')).status, (await phone.call('GET', 'books')).status], [200, 401])
  const kept = laptop.cookie()
  await laptop.call('DELETE', 'login')
  assert.equal((await laptop.call('GET', 'books', undefined, { cookie: kept })).status, 401)
})

test('guessing is slowed down, also with many tries at once', async () => {
  const browser = fresh(), me = browser(), thief = browser()
  await me.call('POST', 'profiles', { name: 'Asha', login: 'asha', password: PASS })
  const tries = await Promise.all(Array.from({ length: 8 }, () => thief.call('POST', 'login', { login: 'asha', password: 'wrong' })))
  assert.deepEqual(tries.map((t) => t.status).sort(), [400, 400, 400, 400, 400, 429, 429, 429])
  assert.equal((await thief.call('POST', 'login', { login: 'asha', password: PASS })).status, 429)
  assert.equal((await me.call('GET', 'books')).status, 200)
})

test('another address works only over HTTPS, and only once the login is on', async () => {
  for (const wrong of ['http://bahi.example.net', 'https://localhost', 'https://bahi.example.net/books', 'bahi.example.net']) assert.throws(() => readAddress(wrong), /BAHI_URL/)
  const shelf = new Shelf(null)
  shelf.create('First book', 'personal', PLAIN_LOOK)
  const app = buildHouse(new Profiles(null, shelf), readAddress('https://bahi.example.net'))
  const call = (path: string, headers: Record<string, string>, body?: unknown) => app.request(`http://localhost/api/${path}`, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined })
  const away = { host: 'bahi.example.net', origin: 'https://bahi.example.net' }, home = { host: 'localhost:4321' }, asha = { name: 'Asha', login: 'asha', password: PASS }
  assert.equal((await call('books', away)).status, 403)
  assert.equal((await call('profiles', away, asha)).status, 403)
  // A proxy that hides the address is still noticed.
  assert.equal((await call('books', { ...home, 'x-forwarded-for': '203.0.113.9' })).status, 403)
  assert.equal((await call('books', home)).status, 200)
  assert.equal((await call('profiles', home, asha)).status, 200)

  assert.equal((await call('books', away)).status, 401)
  const signedIn = await call('login', away, asha), cookie = signedIn.headers.get('set-cookie')!
  assert.match(cookie, /Secure/)
  const mine = { ...away, cookie: cookie.split(';')[0] }
  assert.equal((await call('books', mine)).status, 200)
  assert.equal((await call('books', mine, { name: 'From the phone', template: 'blank', look: PLAIN_LOOK })).status, 200)
  assert.equal((await call('book/first-book/gmail/connect', mine, {})).status, 400)
  for (const wrong of [{ origin: 'https://evil.example' }, { origin: 'http://localhost:4321' }, { host: 'other.example.net' }]) assert.equal((await call('books', { ...mine, ...wrong })).status, 403)
})

/** A login for Asha that can email codes, and the letters it sent. */
async function withCodes() {
  const letters: Letter[] = [], browser = fresh(null, async (_from, letter) => { letters.push(letter) }), me = browser()
  await me.call('POST', 'profiles', { name: 'Asha', login: 'asha', password: PASS })
  await me.call('POST', 'profiles', { name: 'Ravi', login: 'ravi', password: OTHER })
  assert.equal((await me.call('PUT', 'login/sender', { email: 'asha@example.com', app_password: 'abcd efgh ijkl mnop', old: 'not this one' })).status, 400)
  assert.equal((await me.call('PUT', 'login/sender', { email: 'asha@example.com', app_password: 'abcd efgh ijkl mnop', old: PASS })).status, 200)
  return { browser, me, letters, code: () => letters.at(-1)!.text.slice(0, 8) }
}

test('a code from an email signs in once, and can set a new password', async () => {
  const { browser, me, letters, code } = await withCodes(), phone = browser()
  const now = await me.call('GET', 'login')
  assert.deepEqual([now.json.codes, now.json.me.email], [true, 'asha@example.com'])
  assert.doesNotMatch(JSON.stringify(now.json) + JSON.stringify((await me.call('GET', 'profiles')).json), /abcd/)
  const { ticket } = (await phone.call('POST', 'login/code', { login: 'Asha' })).json
  assert.equal(letters.at(-1)!.to, 'asha@example.com')
  assert.doesNotMatch(letters.at(-1)!.subject, /\d/)
  // Too short a password does not use the code up.
  assert.equal((await phone.call('POST', 'login/code/check', { ticket, code: code(), password: 'short' })).status, 400)
  assert.equal((await phone.call('POST', 'login/code/check', { ticket: 'another browser', code: code() })).status, 400)
  assert.equal((await phone.call('POST', 'login/code/check', { ticket, code: code(), password: OTHER })).status, 200)
  // A new password signs the other devices out.
  assert.deepEqual([(await phone.call('GET', 'books')).status, (await me.call('GET', 'books')).status], [200, 401])
  assert.equal((await browser().call('POST', 'login/code/check', { ticket, code: code() })).status, 400)
  assert.equal((await me.call('POST', 'login', { login: 'asha', password: OTHER })).status, 200)
})

test('nobody learns which logins exist, and codes cannot be guessed or asked for endlessly', async () => {
  const { browser, letters, code } = await withCodes(), thief = browser(), sent = letters.length
  for (const login of ['nobody', 'ravi']) {
    const r = await thief.call('POST', 'login/code', { login })
    assert.deepEqual([r.status, Object.keys(r.json)], [200, ['ticket']])
    assert.equal((await thief.call('POST', 'login/code', { login })).status, 429)
  }
  assert.equal(letters.length, sent)
  const { ticket } = (await thief.call('POST', 'login/code', { login: 'asha' })).json, right = code(), wrong = right === '00000000' ? '00000001' : '00000000'
  for (let i = 0; i < 5; i++) assert.equal((await thief.call('POST', 'login/code/check', { ticket, code: wrong })).status, 400)
  assert.equal((await thief.call('POST', 'login/code/check', { ticket, code: right })).status, 400)
})

test('only the owner sets who sends the codes, and each person needs their password to change their address', async () => {
  const { browser, me, letters, code } = await withCodes(), ravi = browser()
  await ravi.call('POST', 'login', { login: 'ravi', password: OTHER })
  assert.equal((await ravi.call('PUT', 'login/sender', { email: 'ravi@example.com', app_password: 'x', old: OTHER })).status, 403)
  assert.equal((await ravi.call('DELETE', 'login/sender')).status, 403)
  assert.equal((await ravi.call('PUT', 'login/email', { email: 'ravi@example.com', old: PASS })).status, 400)
  assert.equal((await ravi.call('PUT', 'login/email', { email: 'ravi@example.com', old: OTHER })).status, 200)
  const { ticket } = (await browser().call('POST', 'login/code', { login: 'ravi' })).json
  assert.equal(letters.at(-1)!.to, 'ravi@example.com')
  // Turning the codes off ends the ones already sent.
  const last = code()
  assert.equal((await me.call('DELETE', 'login/sender')).status, 200)
  assert.equal((await browser().call('POST', 'login/code/check', { ticket, code: last })).status, 400)
  assert.equal((await browser().call('POST', 'login/code', { login: 'asha' })).status, 400)
})

test('a login made by an earlier version still opens', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'bahi-'))
  mkdirSync(join(folder, 'profiles'))
  const old = new DatabaseSync(join(folder, 'profiles', 'login.db'))
  old.exec("CREATE TABLE profiles (id TEXT PRIMARY KEY, name TEXT NOT NULL, login TEXT NOT NULL UNIQUE, password TEXT NOT NULL, owner INTEGER NOT NULL) STRICT; INSERT INTO profiles VALUES ('owner', 'Asha', 'asha', 'x:y', 1)")
  old.close()
  for (let i = 0; i < 2; i++) assert.deepEqual(new Profiles(folder, new Shelf(null)).list(), [{ id: 'owner', name: 'Asha', login: 'asha', owner: true, email: null }])
})

test('an email is handed to the mail server the way it expects', async () => {
  for (const wrong of ['a@b', 'a@example.com\r\nRCPT TO:<b@example.com>', 'a b@example.com', '<a@example.com>', 'a@example.com,b@example.com']) assert.equal(isEmail(wrong), false, wrong)
  const heard: string[] = []
  let refuse = false, drop = false
  const server = createServer((s) => {
    let data = false
    // The other side can hang up hard, as Windows does.
    s.on('error', () => {})
    s.write('220 hello\r\n')
    createInterface({ input: s }).on('error', () => {}).on('line', (l) => {
      heard.push(l)
      if (data) { if (l === '.') { data = false; s.write('250 taken\r\n') } return }
      if (drop) s.resetAndDestroy()
      else if (l.startsWith('EHLO')) s.write('250-hello\r\n250 AUTH PLAIN\r\n')
      else if (l.startsWith('AUTH')) s.write(refuse ? '535 no\r\n' : '235 yes\r\n')
      else if (l === 'DATA') { data = true; s.write('354 go on\r\n') }
      else s.write('250 ok\r\n')
    })
  })
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready))
  const go = async () => { const line = connect((server.address() as AddressInfo).port, '127.0.0.1'); try { await speak(line, { email: 'asha@example.com', password: 'abcdefgh' }, { to: 'ravi@example.com', subject: 'Your code for Bahi', text: `.\n${'नमस्ते '.repeat(20)}` }) } finally { line.destroy() } }
  try {
    await go()
    assert.equal(Buffer.from(heard[1].split(' ')[2], 'base64').toString(), '\0asha@example.com\0abcdefgh')
    assert.deepEqual(heard.slice(2, 5), ['MAIL FROM:<asha@example.com>', 'RCPT TO:<ravi@example.com>', 'DATA'])
    assert.equal(Buffer.from(heard.slice(heard.indexOf('') + 1, heard.indexOf('.')).join(''), 'base64').toString(), `.\n${'नमस्ते '.repeat(20)}`)
    refuse = true
    await assert.rejects(go(), /did not accept/)
    drop = true
    await assert.rejects(go(), /hung up|ECONNRESET/)
  } finally { server.close() }
})

test('the Google key is set once by the owner, kept after a restart, and never given out', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'bahi-')), browser = fresh(folder), owner = browser(), ravi = browser()
  const file = JSON.stringify({ installed: { client_id: '1-a.apps.googleusercontent.com', client_secret: 'made-up' } })
  assert.equal((await owner.call('PUT', 'google_key', { file: 'something else' })).status, 400)
  assert.equal((await owner.call('PUT', 'google_key', { file })).status, 200)
  await owner.call('POST', 'profiles', { name: 'Asha', login: 'asha', password: PASS })
  await owner.call('POST', 'profiles', { name: 'Ravi', login: 'ravi', password: OTHER })
  assert.equal((await ravi.call('PUT', 'google_key', { file })).status, 401)
  await ravi.call('POST', 'login', { login: 'ravi', password: OTHER })
  assert.equal((await ravi.call('PUT', 'google_key', { file })).status, 403)
  const setup = async (who: typeof ravi) => (await who.call('GET', `book/${(await who.call('GET', 'books')).json[0].id}/setup`)).json
  assert.equal((await setup(ravi)).mail.hasKey, true)
  const again = fresh(folder)()
  await again.call('POST', 'login', { login: 'asha', password: PASS })
  const now = await setup(again)
  assert.equal(now.mail.hasKey, true)
  assert.doesNotMatch(JSON.stringify(now), /made-up|googleusercontent/)
})

test('the files can only be read by the person who runs Bahi, and keep nothing of a removed app password', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'bahi-')), secret = 'madeupapppasswrd', me = fresh(folder, async () => {})()
  await me.call('POST', 'profiles', { name: 'Asha', login: 'asha', password: PASS })
  assert.equal((await me.call('PUT', 'login/sender', { email: 'asha@example.com', app_password: secret, old: PASS })).status, 200)
  const login = join(folder, 'profiles', 'login.db')
  assert.ok(readFileSync(login).includes(secret))
  assert.equal((await me.call('DELETE', 'login/sender')).status, 200)
  assert.ok(!readFileSync(login).includes(secret))
  if (process.platform !== 'win32') for (const file of [login, join(folder, 'first-book.db'), join(folder, 'first-book.db-wal')]) assert.equal(statSync(file).mode & 0o777, 0o600)
})

test('a stranger who types a login again and again does not keep its owner out', async () => {
  const browser = fresh(), me = browser(), thief = browser()
  await me.call('POST', 'profiles', { name: 'Asha', login: 'asha', password: PASS })
  await me.call('DELETE', 'login')
  for (let i = 0; i < 5; i++) assert.equal((await thief.call('POST', 'login', { login: 'asha', password: 'wrong password' })).status, 400)
  assert.equal((await thief.call('POST', 'login', { login: 'asha', password: PASS })).status, 429)
  // The browser she used before counts its own tries, and opens nothing without the password.
  assert.equal((await me.call('GET', 'books')).status, 401)
  assert.equal((await me.call('POST', 'login', { login: 'asha', password: PASS })).status, 200)
  // A new password makes every browser a stranger again, apart from the one that set it.
  assert.equal((await me.call('PUT', 'login/password', { old: PASS, password: OTHER })).status, 200)
  for (let i = 0; i < 5; i++) await me.call('POST', 'login', { login: 'asha', password: 'wrong password' })
  assert.equal((await me.call('POST', 'login', { login: 'asha', password: OTHER })).status, 429)
})

test('many made up logins at once do not hold up the sign in', async () => {
  const browser = fresh(), me = browser(), thief = browser()
  await me.call('POST', 'profiles', { name: 'Asha', login: 'asha', password: PASS })
  const all = Promise.all(Array.from({ length: 30 }, (_, i) => thief.call('POST', 'login', { login: `nobody ${i}`, password: PASS })))
  assert.equal((await me.call('POST', 'login', { login: 'asha', password: PASS })).status, 200)
  assert.equal((await all).filter((r) => r.status === 429).length, 20)
  assert.equal((await thief.call('POST', 'login', { login: 'asha', password: 'x'.repeat(30_000) })).status, 413)
})

test('a login ends after a week without use, and after 30 days at most', async (t) => {
  const day = 86_400_000
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2027, 0, 2) })
  const me = fresh()()
  await me.call('POST', 'profiles', { name: 'Asha', login: 'asha', password: PASS })
  const books = async () => (await me.call('GET', 'books')).status
  // Used every six days, it goes on until day 30.
  for (let n = 0; n < 4; n++) { t.mock.timers.tick(6 * day); assert.equal(await books(), 200) }
  t.mock.timers.tick(6 * day)
  assert.equal(await books(), 401)
  await me.call('POST', 'login', { login: 'asha', password: PASS })
  t.mock.timers.tick(6 * day)
  assert.equal(await books(), 200)
  t.mock.timers.tick(7 * day)
  assert.equal(await books(), 401)
})

test('a login from before unused ones ended keeps working', () => {
  const folder = mkdtempSync(join(tmpdir(), 'bahi-'))
  mkdirSync(join(folder, 'profiles'))
  const old = new DatabaseSync(join(folder, 'profiles', 'login.db')), token = createHash('sha256').update('made up').digest('hex')
  old.exec(`CREATE TABLE profiles (id TEXT PRIMARY KEY, name TEXT NOT NULL, login TEXT NOT NULL UNIQUE, password TEXT NOT NULL, owner INTEGER NOT NULL) STRICT;
    CREATE TABLE sessions (token TEXT PRIMARY KEY, profile TEXT NOT NULL REFERENCES profiles (id) ON DELETE CASCADE, until INTEGER NOT NULL) STRICT;
    INSERT INTO profiles VALUES ('owner', 'Asha', 'asha', 'x:x', 1); INSERT INTO sessions VALUES ('${token}', 'owner', ${Date.now() + 29 * 86_400_000})`)
  old.close()
  assert.equal(new Profiles(folder, new Shelf(null)).who('made up')?.name, 'Asha')
})
