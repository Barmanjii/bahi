import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, mock, test } from 'node:test'
import { today } from '../shared/dates.ts'
import { PLAIN_LOOK } from '../shared/look.ts'
import { buildServer } from '../server/books.ts'
import { openLedger, writeSetting } from '../server/db.ts'
import { disconnect, mailboxes, readGmail, readKey, setKey } from '../server/gmail.ts'
import { Shelf } from '../server/shelf.ts'
import { fromBank, textOf } from '../server/mail.ts'

const SCOPE = 'https://www.googleapis.com/auth/gmail.readonly'
const KEY_FILE = JSON.stringify({ installed: { client_id: '123-abc.apps.googleusercontent.com', client_secret: 'made-up', redirect_uris: ['http://localhost'] } })
const ME = 'someone@example.com'
const b64 = (text: string) => Buffer.from(text).toString('base64url')
const dmy = today().split('-').reverse().join('-')
const message = (id: string, from: string, html: string, more: { name: string; value: string }[] = []) => ({
  id, internalDate: String(Date.now()), payload: { mimeType: 'multipart/alternative', headers: [{ name: 'From', value: from }, { name: 'Subject', value: 'Alert' }, ...more],
    parts: [{ mimeType: 'text/plain', body: { data: b64('Open this mail in a browser.') } }, { mimeType: 'text/html', body: { data: b64(html) } }] },
})
const spent = (shop: string, n = 100) => `<style>p{color:red}</style><p>Dear Customer,</p><p>Rs.${n}.00 spent on your card ending <b>4821</b> at ${shop} on ${dmy}.</p>`

let google: { me: string; asked: string[]; scope: string; messages: ReturnType<typeof message>[]; refresh: () => Response; slow: number }
/** Stands in for Google, so no test goes to the internet. */
beforeEach(() => {
  setKey(readKey(KEY_FILE))
  google = { me: ME, asked: [], scope: SCOPE, messages: [], refresh: () => Response.json({ access_token: 'again', expires_in: 3600 }), slow: 0 }
  mock.method(globalThis, 'fetch', async (input: string, init?: RequestInit) => {
    const url = new URL(input), body = new URLSearchParams(String(init?.body ?? ''))
    google.asked.push(`${url.pathname}?${url.searchParams.get('q') ?? body.toString()}`)
    if (url.href === 'https://oauth2.googleapis.com/token') return body.get('grant_type') === 'refresh_token' ? google.refresh() : Response.json({ access_token: 'first', refresh_token: google.me === ME ? 'keep-me' : `keep-me-${google.me}`, expires_in: 3600, scope: google.scope })
    if (url.href === 'https://oauth2.googleapis.com/revoke') return Response.json({})
    assert.equal(url.origin, 'https://gmail.googleapis.com')
    if (url.pathname.endsWith('/profile')) return Response.json({ emailAddress: google.me })
    if (google.slow-- > 0) return Response.json({ error: { errors: [{ reason: 'rateLimitExceeded' }] } }, { status: 429 })
    if (url.pathname.endsWith('/messages/b1/attachments/att-1')) return Response.json({ data: b64('%PDF made up') })
    const id = url.pathname.match(/\/messages\/(\w+)$/)?.[1]
    return Response.json(id ? google.messages.find((m) => m.id === id) : { messages: google.messages.map((m) => ({ id: m.id })) })
  })
})
afterEach(() => mock.restoreAll())

function server() {
  // A shelf in memory is the demo's, which refuses Gmail.
  const shelf = new Shelf(mkdtempSync(join(tmpdir(), 'bahi-'))), book = shelf.create('Home', 'personal', PLAIN_LOOK)
  const app = buildServer(shelf)
  const go = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => app.request(`http://localhost:4321${path}`, { method, headers: { host: 'localhost:4321', 'content-type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined })
  const call = async (method: string, path: string, body?: unknown) => { const r = await go(method, `/api/book/${book.id}/${path}`, body); return { status: r.status, json: await r.json() as any } }
  const connect = async () => {
    const url = new URL((await call('POST', 'gmail/connect', { days: '90' })).json.url), state = url.searchParams.get('state')!
    return { url, state, back: await go('GET', `/gmail?state=${state}&code=abc`, undefined, { 'sec-fetch-site': 'cross-site' }) }
  }
  return { call, go, connect, db: shelf.get(book.id)!.db }
}

test('connecting asks to read only, comes back to the inbox, and keeps the token out of every answer', async () => {
  const { call, connect, go } = server()
  const { url, state, back } = await connect()
  assert.equal(url.origin + url.pathname, 'https://accounts.google.com/o/oauth2/v2/auth')
  assert.equal(url.searchParams.get('scope'), SCOPE)
  assert.equal(url.searchParams.get('redirect_uri'), 'http://127.0.0.1:4321/gmail')
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256')
  assert.equal(back.headers.get('location'), 'http://localhost:4321/#/settings?mail=connected')
  const setup = (await call('GET', 'setup')).json
  assert.equal(setup.mail.boxes[0].email, ME)
  for (const path of ['setup', 'export']) assert.doesNotMatch(JSON.stringify((await call('GET', path)).json), /keep-me|made-up/)
  // A code works once, and one this app did not make never does.
  for (const s of [state, 'invented']) assert.equal((await go('GET', `/gmail?state=${s}&code=abc`)).headers.get('location'), '/#/settings?mail=late')
})

test('without permission to read mails nothing is connected', async () => {
  const { call, connect } = server()
  google.scope = 'openid'
  assert.match((await connect()).back.headers.get('location')!, /mail=refused/)
  assert.equal((await call('GET', 'setup')).json.mail.boxes.length, 0)
  assert.equal((await call('POST', 'gmail/read', { email: ME })).status, 400)
})

test('mails from banks are read once, and others are left alone', async () => {
  const { call, connect } = server()
  await call('POST', 'accounts', { name: 'Neem card', kind: 'card', last4: '4821' })
  await connect()
  google.slow = 1
  google.messages = [
    message('a1', 'Neem Bank <alerts@neem.bank.in>', spent('DOSA CORNER')),
    message('a2', 'alerts@neem.bank.in <someone@else.example>', spent('FAKE SHOP')),
    message('a3', 'Neem Bank <alerts@neem.bank.in>', spent('FAKE BANK'), [{ name: 'Authentication-Results', value: 'mx.google.com; dkim=fail; dmarc=fail (p=NONE)' }]),
    ...Array.from({ length: 45 }, (_, i) => message(`n${i}`, 'alerts@neem.bank.in', '<p>Our branch has moved.</p>')),
  ]
  const first = (await call('POST', 'gmail/read', { email: ME })).json
  assert.deepEqual(first, { found: 1, left: 8, total: 48, wait: 0 })
  assert.deepEqual((await call('POST', 'gmail/read', { email: ME })).json, { found: 0, left: 0, total: 48, wait: 0 })
  const items = (await call('GET', 'inbox')).json
  assert.deepEqual(items.map((i: any) => [i.who, i.amount]), [['Dosa Corner', -10000]])
  await call('POST', 'inbox/skip', { ids: [items[0].id] })
  assert.equal((await call('POST', 'gmail/read', { email: ME })).json.found, 0)
  assert.equal((await call('GET', 'inbox')).json.length, 0)
  assert.ok(google.asked.some((a) => /\/messages\?from:\(bank\.in OR .+\) after:\d+$/.test(a)))
})

test('many mails are read at the pace Google allows, and a refusal only means a pause', async () => {
  const { call, connect } = server()
  await connect()
  google.messages = Array.from({ length: 120 }, (_, i) => message(`n${i}`, 'alerts@neem.bank.in', spent(`SHOP ${i}`, 100 + i)))
  const read = async () => (await call('POST', 'gmail/read', { email: ME })).json
  assert.deepEqual([await read(), await read()].map((r) => [r.left, r.wait]), [[80, 0], [40, 0]])
  const paused = await read()
  assert.deepEqual([paused.found, paused.left], [10, 30])
  assert.ok(paused.wait > 0 && paused.wait <= 60)
  assert.equal((await read()).found, 0)
  const later = Date.now() + 61_000
  mock.method(Date, 'now', () => later)
  mock.method(globalThis, 'setTimeout', (go: () => void) => { queueMicrotask(go); return 0 })
  google.slow = 1000
  const refused = await read()
  assert.deepEqual([refused.left, refused.wait], [30, 60])
  google.slow = 0
  const end = await read()
  assert.deepEqual([end.found, end.left, end.wait], [30, 0, 0])
  assert.equal((await call('GET', 'inbox')).json.length, 120)
})

test('the PDF of a statement mail is fetched when asked for, and only from mails that were read', async () => {
  const { call, connect } = server()
  await connect()
  const html = '<p>The statement for your card ending 4821 is attached.</p>', mail = message('b1', 'cards@neem.bank.in', html)
  mail.payload.headers[1].value = 'Your card statement'
  const parts: object[] = mail.payload.parts
  parts.push({ mimeType: 'application/octet-stream', filename: 'NOV.PDF', body: { attachmentId: 'att-1' } })
  const plain = message('b2', 'cards@neem.bank.in', html)
  plain.payload.headers[1].value = 'Your card statement'
  google.messages = [mail, plain]
  await call('POST', 'gmail/read', { email: ME })
  const items = (await call('GET', 'inbox')).json
  assert.deepEqual(items.map((i: any) => [i.kind, i.attached]), [['unread', true], ['unread', true]])
  const results = await Promise.all(items.map((i: any) => call('GET', `inbox/${i.id}/pdf`)))
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 400])
  assert.deepEqual(results.find((r) => r.status === 200)!.json, { name: 'NOV.PDF', data: Buffer.from('%PDF made up').toString('base64') })
  await call('POST', 'inbox', { text: 'Statement ready. Total amount due: Rs 900.00. Rs 60.00 spent on your card ending 4821 at CHAI POINT.' })
  const pasted = (await call('GET', 'inbox')).json.find((i: any) => i.sender === 'Pasted by you')
  assert.equal((await call('GET', `inbox/${pasted.id}/pdf`)).status, 400)
})

test('payments go in by themselves only when asked to, for a known card, and a pasted mail still waits', async () => {
  const { call, connect } = server()
  await connect()
  const proof = (value: string) => [{ name: 'Authentication-Results', value }], good = proof('mx.google.com; dkim=pass; dmarc=pass (p=REJECT) header.from=neem.bank.in')
  await call('POST', 'accounts', { name: 'Gold card', kind: 'card', last4: '4821' })
  google.messages = [message('a1', 'alerts@neem.bank.in', spent('DOSA CORNER'), good), message('a2', 'alerts@neem.bank.in', spent('KITE SHOP', 250).replace('4821', '9999'), good)]
  await call('POST', 'gmail/read', { email: ME })
  assert.equal((await call('GET', 'transactions')).json.count, 0)
  assert.equal((await call('PUT', 'gmail/auto', { auto: true })).status, 200)
  assert.equal((await call('GET', 'setup')).json.mail.auto, true)
  assert.equal((await call('GET', 'transactions')).json.count, 1)
  assert.equal((await call('GET', 'inbox')).json.length, 1)

  google.messages.push(message('a3', 'alerts@neem.bank.in', spent('TEA STALL', 30), good))
  for (let n = 0; n < 2; n++) await call('POST', 'gmail/read', { email: ME })
  assert.equal((await call('GET', 'transactions')).json.count, 2)
  assert.equal((await call('GET', 'setup')).json.mail.auto, true)

  // Not proven by Google, and one where the sender only claims it is.
  google.messages.push(message('a4', 'alerts@neem.bank.in', spent('NO PROOF', 40)), message('a5', 'alerts@neem.bank.in', spent('CLAIMED', 50), proof('mx.google.com; spf=pass smtp.mailfrom="; dmarc=pass"@example.com')),
    message('a8', 'x@example.com, <alerts@neem.bank.in>', spent('TWO SENDERS', 60), proof('mx.google.com; dkim=pass; dmarc=pass (p=NONE) header.from=example.com')))
  // A statement and its reminder are one bill.
  const bill = `Your statement for the card ending 4821 is ready. Total amount due: Rs 900.00. Minimum amount due: Rs 60.00. Payment due date: ${dmy}.`
  google.messages.push(message('a6', 'alerts@neem.bank.in', bill, good), message('a7', 'alerts@neem.bank.in', bill, good))
  await call('POST', 'gmail/read', { email: ME })
  assert.equal((await call('GET', 'transactions')).json.count, 2)
  assert.equal((await call('GET', 'setup')).json.bills.length, 1)
  assert.deepEqual((await call('GET', 'inbox')).json.map((i: any) => i.amount).sort(), [-4000, -5000, -6000, -25000].sort())
})

test('a payment told by mail and by SMS is one payment, whichever comes first', async () => {
  const { call, connect } = server()
  await connect()
  await call('POST', 'accounts', { name: 'Gold card', kind: 'card', last4: '4821' })
  const good = [{ name: 'Authentication-Results', value: 'mx.google.com; dkim=pass; dmarc=pass (p=REJECT) header.from=neem.bank.in' }]
  const upi = (ref: string, n = 340) => `Rs.${n}.00 has been debited from account 4821 to VPA dosa@okbank DOSA CORNER on ${dmy}. Your UPI transaction reference number is ${ref}.`
  const waiting = async () => (await call('GET', 'inbox')).json.map((i: any) => [i.amount, i.proven])

  // The SMS first. The mail adds nothing but its proof. A second payment of the same amount has its own reference.
  await call('POST', 'inbox', { text: upi('612345678901') })
  google.messages = [message('a1', 'alerts@neem.bank.in', `<p>${upi('612345678901')}</p>`, good), message('a2', 'alerts@neem.bank.in', `<p>${upi('612345678902')}</p>`, good)]
  await call('POST', 'gmail/read', { email: ME })
  assert.deepEqual(await waiting(), [[-34000, true], [-34000, true]])
  // The mail first, and already written in the book.
  await call('PUT', 'gmail/auto', { auto: true })
  assert.equal((await call('GET', 'transactions')).json.count, 2)
  assert.equal((await call('POST', 'inbox', { text: `${upi('612345678902')} Call us.` })).status, 400)

  // Without a reference, one mail stands for one SMS.
  const sms = (shop: string) => ({ text: `Rs 75.00 spent on your card XX821 at ${shop} on ${dmy}.` })
  google.messages.push(message('a3', 'alerts@neem.bank.in', spent('CHAI POINT', 75), good))
  await call('POST', 'gmail/read', { email: ME })
  assert.equal((await call('POST', 'inbox', sms('CHAI POINT'))).status, 400)
  assert.deepEqual((await call('POST', 'inbox', sms('CHAI POINT PUNE'))).json, { found: 1 })
  assert.equal((await call('GET', 'transactions')).json.count, 3)
})

test('when Google ends the connection the person is told, and disconnecting forgets the mailbox', async () => {
  const { call, connect, db } = server()
  await connect()
  google.refresh = () => Response.json({ error: 'invalid_grant' }, { status: 400 })
  mock.method(Date, 'now', () => new Date().getTime() + 2 * 36e5)
  const refused = await call('POST', 'gmail/read', { email: ME })
  assert.match(refused.json.error, /Connect it again/)
  assert.equal((await call('GET', 'setup')).json.mail.boxes[0].ended, true)
  assert.deepEqual((await call('DELETE', 'gmail', { email: ME })).json, { told: true })
  assert.ok(google.asked.includes('/revoke?token=keep-me'))
  assert.equal(db.prepare("SELECT value FROM settings WHERE key = 'gmail'").get()!.value, '[]')
})

test('disconnecting while mails are being read does not bring the mailbox back', async () => {
  const { call, connect, db } = server()
  await connect()
  google.refresh = () => { db.prepare("UPDATE settings SET value = 'null' WHERE key = 'gmail'").run(); return Response.json({ error: 'invalid_grant' }, { status: 400 }) }
  mock.method(Date, 'now', () => new Date().getTime() + 2 * 36e5)
  assert.equal((await call('POST', 'gmail/read', { email: ME })).status, 400)
  assert.deepEqual((await call('GET', 'setup')).json.mail.boxes, [])
})

test('only real bank addresses count, and HTML becomes readable text', () => {
  for (const good of ['alerts@neem.bank.in', 'x@alerts.neem.bank.in', 'a@icicibank.com']) assert.ok(fromBank(good), good)
  for (const fake of ['a@bank.in.example', 'a@neembank.in', 'a@notsc.com', 'bank.in@example.com']) assert.ok(!fromBank(fake), fake)
  assert.equal(textOf('<table><tr><td>Amount&nbsp;</td><td>&#8377; 5</td></tr><tr><td>Tom &amp; Co</td></tr></table>', true).trim(), 'Amount ₹ 5\n\n Tom & Co'.replace('\n\n ', '\n\n'))
  assert.equal(textOf('<head><title>No</title></head>Paid<br/>Rs 5<!-- a > b <b>no</b> --> to<script>if (a<b) no()</script> <b>Tom</b><style>p>a{}</style><a href="x"', true).trim(), 'Paid\nRs 5 to Tom')
})

test('the key file from Google is read, and anything else is refused with the reason', async () => {
  assert.deepEqual(readKey(KEY_FILE), { id: '123-abc.apps.googleusercontent.com', secret: 'made-up' })
  assert.throws(() => readKey(KEY_FILE.replace('installed', 'web')), /Desktop app/)
  for (const wrong of ['', 'null', '[]', '{}', 'not json', KEY_FILE.replace('googleusercontent', 'example'), KEY_FILE.replace('"made-up"', '7')]) assert.throws(() => readKey(wrong), /not a key file/)
  const { call } = server()
  setKey(null)
  assert.equal((await call('GET', 'setup')).json.mail.hasKey, false)
  assert.equal((await call('POST', 'gmail/connect', { days: '90' })).status, 400)
})

test('any number of mailboxes fill one book, each on its own, and a payment they share counts once', async () => {
  const { call, connect, db } = server(), boxes = async () => (await call('GET', 'setup')).json.mail.boxes
  await call('POST', 'accounts', { name: 'Gold card', kind: 'card', last4: '4821' })
  const good = [{ name: 'Authentication-Results', value: 'mx.google.com; dkim=pass; dmarc=pass (p=REJECT) header.from=neem.bank.in' }]
  const mail = (id: string, shop: string, n = 100) => message(id, 'alerts@neem.bank.in', spent(shop, n), good)
  const read = async (email: string, ...messages: ReturnType<typeof message>[]) => { google.messages = messages; return (await call('POST', 'gmail/read', { email })).json }
  const all = ['one@example.com', 'two@example.com', 'three@example.com', 'four@example.com']
  for (const email of all) { google.me = email; await connect() }
  assert.deepEqual((await boxes()).map((b: any) => b.email), all)
  assert.doesNotMatch(JSON.stringify((await call('GET', 'setup')).json), /keep-me/)

  // Two equal payments stay two, and the copies in the other mailboxes add nothing, unless one holds a third.
  assert.equal((await read(all[0], mail('a1', 'DOSA CORNER'), mail('a2', 'DOSA CORNER'))).found, 2)
  assert.equal((await read(all[1], mail('b1', 'DOSA CORNER'), mail('b2', 'DOSA CORNER'))).found, 0)
  assert.equal((await read(all[2], mail('c1', 'DOSA CORNER'), mail('c2', 'DOSA CORNER'), mail('c3', 'DOSA CORNER'))).found, 1)
  // The same amount in another shop is another payment.
  assert.equal((await read(all[3], mail('d1', 'KITE SHOP'))).found, 1)
  // Copies in several mailboxes are still one payment to an SMS.
  const sms = { text: `Rs 75.00 spent on your card XX821 at CHAI POINT on ${dmy}.` }
  assert.equal((await read(all[0], mail('a3', 'CHAI POINT', 75))).found, 1)
  assert.equal((await read(all[1], mail('b3', 'CHAI POINT', 75))).found, 0)
  assert.equal((await call('POST', 'inbox', sms)).status, 400)
  assert.deepEqual((await call('POST', 'inbox', { text: `${sms.text} Thank you.` })).json, { found: 1 })

  // Connecting one again replaces only that one, and so does disconnecting.
  assert.equal((await call('PUT', 'gmail/auto', { auto: true })).status, 200)
  google.me = all[1]
  await connect()
  const now = await boxes()
  assert.deepEqual(now.map((b: any) => [b.email, b.readAt === null]), [[all[0], false], [all[1], true], [all[2], false], [all[3], false]])
  await call('DELETE', 'gmail', { email: all[2] })
  assert.ok(google.asked.includes(`/revoke?token=keep-me-${encodeURIComponent(all[2])}`))
  assert.deepEqual((await boxes()).map((b: any) => b.email), [all[0], all[1], all[3]])
  assert.equal((await call('GET', 'setup')).json.mail.auto, true)
  assert.equal((await call('POST', 'gmail/read', { email: all[2] })).status, 400)
  assert.equal((await call('POST', 'delete_everything', { confirm: 'delete' })).status, 200)
  assert.equal(google.asked.filter((a) => a.startsWith('/revoke')).length, 4)
  assert.equal(db.prepare("SELECT value FROM settings WHERE key = 'gmail'").get()?.value, '[]')
})

test('a mailbox connected in an earlier version stays connected, and its mails are known to be from it', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'bahi-')), path = join(folder, 'home.db'), old = openLedger(path)
  old.exec("ALTER TABLE inbox DROP COLUMN box; PRAGMA user_version = 13")
  writeSetting(old, 'gmail', JSON.stringify({ key: { id: 'x', secret: 'y' }, email: ME, refresh: 'keep-me', since: 1, readAt: 2, auto: true }))
  old.exec("INSERT INTO inbox (mail_id, kind, state, sender, subject, received_on) VALUES ('gmail:a', 'unread', 'new', 's', 's', '2026-12-01'), ('pasted:b', 'unread', 'new', 's', 's', '2026-12-01')")
  old.close()
  const db = openLedger(path)
  assert.deepEqual(mailboxes(db), { boxes: [{ email: ME, readAt: 2, ended: false }], auto: true, hasKey: true })
  assert.deepEqual(db.prepare('SELECT box FROM inbox ORDER BY id').all().map((r) => r.box), [ME, null])
  db.close()
  // A book that never had a mailbox opens too.
  for (const value of [null, 'null']) {
    const other = join(folder, `${value}.db`), b = openLedger(other)
    if (value) writeSetting(b, 'gmail', value)
    b.exec('ALTER TABLE inbox DROP COLUMN box; PRAGMA user_version = 13')
    b.close()
    const again = openLedger(other)
    assert.deepEqual(mailboxes(again).boxes, [])
    again.close()
  }
})

test('the access to Gmail moves out of the book, and nobody has to connect again', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'bahi-')), path = join(folder, 'home.db'), beside = join(folder, 'home.gmail.json')
  const two = 'two@example.com', box = (email: string) => ({ key: { id: 'x', secret: 'made-up-secret' }, email, refresh: `keep-${email}`, since: 1, readAt: 2, auto: false })
  const old = openLedger(path)
  writeSetting(old, 'gmail', JSON.stringify([box(ME), box(two)]))
  old.close()
  const shelf = new Shelf(folder), app = buildServer(shelf)
  const call = async (method: string, to: string, body: unknown) => (await app.request(`http://localhost:4321/api/book/${to}`, { method, headers: { host: 'localhost:4321', 'content-type': 'application/json' }, body: JSON.stringify(body) })).json()
  const secrets = () => readdirSync(folder).filter((f) => f !== 'home.gmail.json' && /keep-|made-up-secret/.test(readFileSync(join(folder, f), 'latin1')))
  // Neither the book nor the log beside it still holds a token.
  assert.deepEqual(secrets(), [])
  if (process.platform !== 'win32') assert.equal(statSync(beside).mode & 0o777, 0o600)
  for (const email of [ME, two]) {
    assert.equal((await call('POST', 'home/gmail/read', { email })).found, 0)
    assert.ok(google.asked.some((a) => a.includes(`refresh_token=keep-${encodeURIComponent(email)}`)))
  }
  assert.deepEqual(mailboxes(shelf.get('home')!.db).boxes.map((b) => [b.email, b.ended]), [[ME, false], [two, false]])
  assert.deepEqual(secrets(), [])

  // Only the book reaches somebody else, and it opens no mailbox there.
  shelf.get('home')!.db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  const away = mkdtempSync(join(tmpdir(), 'bahi-')), asked = google.asked.length
  copyFileSync(path, join(away, 'home.db'))
  const there = new Shelf(away).get('home')!.db
  assert.deepEqual(mailboxes(there).boxes.map((b) => [b.email, b.ended]), [[ME, true], [two, true]])
  await assert.rejects(readGmail(there, ME), /Connect someone@example.com again/)
  assert.equal(google.asked.length, asked)

  // Opened again it still works, and disconnecting takes out only that one.
  for (const { id } of shelf.list()) shelf.get(id)!.db.close()
  const again = new Shelf(folder).get('home')!.db
  assert.deepEqual(await disconnect(again, ME), { told: true })
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(beside, 'utf8'))), [two])
  await disconnect(again, two)
  assert.ok(!existsSync(beside))
})
