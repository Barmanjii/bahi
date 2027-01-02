import { createHash, randomBytes } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Mailboxes } from '../shared/types.ts'
import { readAccess, writeAccess } from './access.ts'
import type { Access } from './access.ts'
import { readSetting, writeSetting } from './db.ts'
import { bad } from './http.ts'
import { addFromInbox, inbox, takeMails } from './inbox.ts'
import { fromBank, readMail, SENDERS, textOf } from './mail.ts'
import type { Mail } from './mail.ts'

/**
 * Reads bank mails from a person's own Gmail. Google is the only address on the internet this app ever talks to, and only after
 * they connect. The permission is read only, and the token stays in a file of its own, never in the book or an export.
 */
const SCOPE = 'https://www.googleapis.com/auth/gmail.readonly'
const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me'
/** The Google key of this copy of Bahi. Everyone who uses this copy connects with it. */
let shared: Key | null = null
const BATCH = 40, AT_ONCE = 10
/** Google lets a person read 100 whole mails a minute, so this stays a little below it. */
const A_MINUTE = 90

export interface Key { id: string; secret: string }
interface Box { email: string; since: number; readAt: number | null; ended?: boolean; auto?: boolean }
interface Saved extends Box, Access {}
interface Live { token?: string; until?: number; queue?: string[]; total: number; began: number; read?: number[] }
interface Started { db: DatabaseSync; key: Key; verifier: string; redirect: string; back: string; since: number; until: number }

/** Sign-ins that were started and not finished yet, by their one time code. */
const started = new Map<string, Started>()
const live = new WeakMap<DatabaseSync, Map<string, Live>>()

/** What the book itself says about its mailboxes. Earlier versions kept a single one, or null, and the access with it. */
const inBook = (db: DatabaseSync) => [JSON.parse(readSetting(db, 'gmail') ?? 'null') as Box | (Box & Partial<Access>)[] | null].flat().filter((b) => b !== null) as (Box & Partial<Access>)[]
/** The connected mailboxes. One without its access, such as in a book from another computer, has to be connected again. */
const saved = (db: DatabaseSync): Saved[] => {
  const boxes = inBook(db), access = boxes.length ? readAccess(db) : {}
  return boxes.map((b) => {
    const has = b.refresh && b.key ? { key: b.key, refresh: b.refresh } : Object.hasOwn(access, b.email) ? access[b.email] : null
    return has ? { ...b, ...has } : { ...b, key: { id: '', secret: '' }, refresh: '', ended: true }
  })
}
const save = (db: DatabaseSync, boxes: Saved[]) => {
  // The access goes first, so that a mailbox is never left without it half way.
  writeAccess(db, Object.fromEntries(boxes.filter((b) => b.refresh).map((b) => [b.email, { key: b.key, refresh: b.refresh }])))
  writeSetting(db, 'gmail', JSON.stringify(boxes.map(({ key: _key, refresh: _refresh, ...box }): Box => box)))
}
/** Takes the access that an earlier version kept in the book out of it. */
export function moveAccess(db: DatabaseSync) {
  if (!inBook(db).some((b) => b.refresh)) return
  save(db, saved(db))
  // The log beside the book still has the old words until it is emptied.
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
}
const change = (db: DatabaseSync, box: Saved) => save(db, saved(db).map((b) => (b.email === box.email ? box : b)))
/** The same box as it is now, or nothing when it was disconnected or connected again in the meantime. */
const still = (db: DatabaseSync, box: Saved) => saved(db).find((b) => b.email === box.email && b.refresh === box.refresh)
const liveOf = (db: DatabaseSync, email: string) => {
  const all = live.get(db) ?? new Map<string, Live>()
  live.set(db, all)
  const now = all.get(email) ?? { total: 0, began: 0 }
  all.set(email, now)
  return now
}

/** Sets the Google key everyone connects with from now on. A mailbox that is connected already keeps its own. */
export function setKey(key: Key | null) { shared = key }

/** Reads the key from the file that Google offers for download. */
export function readKey(file: string): Key {
  let all: unknown = null
  try { all = JSON.parse(file) } catch { /* Said below. */ }
  const { web, installed } = (all ?? {}) as { web?: unknown; installed?: { client_id?: unknown; client_secret?: unknown } }
  if (web) throw bad('That key is for a website. Make one of the type Desktop app, and choose its file.')
  const id = installed?.client_id, secret = installed?.client_secret
  if (typeof id !== 'string' || !/^[\w-]{1,150}\.apps\.googleusercontent\.com$/.test(id) || typeof secret !== 'string' || !/^[\w-]{1,200}$/.test(secret)) throw bad('That is not a key file from Google. Its name starts with client_secret and ends in .json.')
  return { id, secret }
}

/** The connected mailboxes, without anything secret. */
export function mailboxes(db: DatabaseSync): Mailboxes {
  const all = saved(db)
  return { boxes: all.map((b) => ({ email: b.email, readAt: b.readAt, ended: b.ended === true })), auto: all.some((b) => b.auto), hasKey: shared !== null }
}

async function ask(url: string, init: RequestInit = {}): Promise<Response> {
  try { return await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) }) }
  catch { throw bad('Could not reach Google. Check your internet connection and try again.') }
}
const form = (fields: Record<string, string>): RequestInit => ({ method: 'POST', body: new URLSearchParams(fields) })

/** Starts a sign-in and gives the address of Google's page. `host` is this app's own address, where Google sends the person back. */
export function startConnect(db: DatabaseSync, host: string, days: number): string {
  const key = shared
  if (!key) throw bad('Choose the key file from Google first.')
  for (const [code, s] of started) if (s.until < Date.now()) started.delete(code)
  const state = randomBytes(24).toString('base64url'), verifier = randomBytes(48).toString('base64url')
  const redirect = `http://127.0.0.1${host.match(/:\d+$/)?.[0] ?? ''}/gmail`
  started.set(state, { db, key, verifier, redirect, back: `http://${host}`, since: Date.now() - days * 864e5, until: Date.now() + 15 * 60_000 })
  return `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
    client_id: key.id, redirect_uri: redirect, response_type: 'code', scope: SCOPE, state,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', prompt: 'consent select_account',
  })}`
}

/** Finishes a sign-in when Google sends the person back. Gives the page to show next. */
export async function finishConnect(state: string, code: string | undefined): Promise<string> {
  const s = started.get(state)
  started.delete(state)
  if (!s || s.until < Date.now()) return '/#/settings?mail=late'
  const page = (mail: string) => `${s.back}/#/settings?mail=${mail}`
  if (!code) return page('refused')
  try {
    const answer = await ask('https://oauth2.googleapis.com/token', form({
      client_id: s.key.id, ...(s.key.secret && { client_secret: s.key.secret }), code, code_verifier: s.verifier, grant_type: 'authorization_code', redirect_uri: s.redirect,
    }))
    const t = await answer.json() as { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string }
    if (!answer.ok || !t.access_token || !t.refresh_token) return page('failed')
    // A person can leave the box for mail unticked on Google's page.
    if (!t.scope?.split(' ').includes(SCOPE)) return page('refused')
    const profile = await ask(`${GMAIL}/profile`, { headers: { authorization: `Bearer ${t.access_token}` } })
    if (!profile.ok) return page('failed')
    const { emailAddress } = await profile.json() as { emailAddress: string }
    const all = saved(s.db), box: Saved = { key: s.key, email: emailAddress, refresh: t.refresh_token, since: s.since, readAt: null, auto: all.some((b) => b.auto) }
    save(s.db, all.some((b) => b.email === emailAddress) ? all.map((b) => (b.email === emailAddress ? box : b)) : [...all, box])
    const now = liveOf(s.db, emailAddress)
    Object.assign(now, { token: t.access_token, until: Date.now() + (t.expires_in ?? 0) * 1000, queue: undefined, total: 0, began: 0 })
    return page('connected')
  } catch { return page('failed') }
}

async function token(db: DatabaseSync, s: Saved, now: Live): Promise<string> {
  if (!s.refresh) throw bad(`Connect ${s.email} again. This book has no access to it here.`)
  if (now.token && now.until! > Date.now() + 60_000) return now.token
  const answer = await ask('https://oauth2.googleapis.com/token', form({ client_id: s.key.id, ...(s.key.secret && { client_secret: s.key.secret }), refresh_token: s.refresh, grant_type: 'refresh_token' }))
  const t = await answer.json().catch(() => ({})) as { access_token?: string; expires_in?: number; error?: string }
  if (t.error === 'invalid_grant') {
    // Disconnecting while Google was answering ends the token too, and must not bring the mailbox back.
    if (still(db, s)) change(db, { ...s, ended: true })
    throw bad(`Google has ended the connection to ${s.email}. Connect it again.`)
  }
  if (!answer.ok || !t.access_token) throw bad('Google did not answer as expected. Try again later.')
  now.until = Date.now() + (t.expires_in ?? 0) * 1000
  return now.token = t.access_token
}

/** Google wants a pause of about a minute. */
class TooFast extends Error {}

/** Asks Gmail for something, trying again a few times when it says to slow down. */
async function get<T>(path: string, bearer: string): Promise<T | null> {
  for (let wait = 1000; ; wait *= 2) {
    const answer = await ask(`${GMAIL}/${path}`, { headers: { authorization: `Bearer ${bearer}` } })
    if (answer.ok) return await answer.json() as T
    if (answer.status === 404) return null
    const why = await answer.text()
    const slow = answer.status === 429 || answer.status >= 500 || (answer.status === 403 && /rateLimitExceeded/i.test(why))
    if (!slow && /accessNotConfigured|SERVICE_DISABLED/.test(why)) throw bad('The Gmail API is not turned on for this Google key. Turn it on in Google Cloud, wait a minute and try again.')
    if (!slow) throw bad('Google refused to show the mails. Connect Gmail again.')
    if (wait > 2000) throw new TooFast('Google asked to slow down. Try again in a minute.')
    await new Promise((done) => setTimeout(done, wait))
  }
}

interface Part { mimeType?: string; headers?: { name: string; value: string }[]; body?: { data?: string; attachmentId?: string }; parts?: Part[]; filename?: string }
interface Message { id: string; internalDate: string; payload: Part }
const bodies = (p: Part): string[] => [
  ...(p.body?.data && !p.filename && /^text\/(plain|html)/.test(p.mimeType ?? '') ? [textOf(Buffer.from(p.body.data, 'base64url').toString('utf8'), p.mimeType!.startsWith('text/html'))] : []),
  ...(p.parts ?? []).flatMap(bodies),
]

/** A Gmail message as plain text, or null when it is not from a bank. */
export function toMail(m: Message): Mail | null {
  const header = (name: string) => m.payload.headers?.find((h) => h.name.toLowerCase() === name)?.value ?? ''
  const from = header('from').match(/<([^<>]+)>\s*$/)?.[1] ?? header('from').trim()
  // Google writes its own result on top. Quoted parts are left out, because the sender chooses them.
  const checks = header('authentication-results').replace(/"[^"]*"/g, '')
  if (!fromBank(from) || /\bdmarc=fail/i.test(checks)) return null
  // The pass has to be for the address shown here, because a mail can name more than one sender.
  const passed = checks.match(/^\s*mx\.google\.com;.*;\s*dmarc=pass\b[^;]*?\bheader\.from=([\w.-]+)/is)?.[1].toLowerCase(), domain = from.split('@').at(-1)!.toLowerCase()
  const proven = passed !== undefined && (domain === passed || domain.endsWith(`.${passed}`))
  const day = new Date(Number(m.internalDate)), pad = (n: number) => String(n).padStart(2, '0')
  const mail = { id: `gmail:${m.id}`, from, subject: header('subject'), date: `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`, proven }
  // Some banks send a plain copy that says nothing, so the copy that can be read wins.
  const texts = bodies(m.payload), good = texts.find((text) => { const r = readMail({ ...mail, text }); return r && r.kind !== 'unread' })
  return { ...mail, text: good ?? texts.join('\n\n') }
}

/** Chooses whether payments and bills go into the book by themselves. Turning it on also adds the ones that wait. */
export function setAuto(db: DatabaseSync, auto: boolean) {
  const all = saved(db)
  if (!all.length) throw bad('Connect Gmail first.')
  save(db, all.map((b) => ({ ...b, auto })))
  if (auto) addKnown(db)
}
/** Adds what Google proved to be from the bank, for an account that the book knows. The rest waits for the person, and so does a pasted mail. */
function addKnown(db: DatabaseSync) {
  const sure = inbox(db).filter((i) => i.proven && i.accountId !== null && i.kind !== 'unread')
  return addFromInbox(db, sure.map((i) => ({ id: i.id, categoryId: i.categoryId, again: false }))).added
}

/** Reads the next few mails of one mailbox. Call it again while `left` is more than zero, after `wait` seconds. */
export async function readGmail(db: DatabaseSync, email: string): Promise<{ found: number; left: number; total: number; wait: number }> {
  const s = saved(db).find((b) => b.email === email)
  if (!s) throw bad('That mailbox is not connected.')
  const now = liveOf(db, email)
  const bearer = await token(db, s, now)
  if (!now.queue) {
    const ids: string[] = [], began = Date.now()
    // Mails can arrive late, so each run looks at one day it has seen before.
    const q = `from:(${SENDERS.join(' OR ')}) after:${Math.floor((s.readAt ? s.since - 864e5 : s.since) / 1000)}`
    try {
      for (let next: string | undefined = ''; next !== undefined;) {
        const page: { messages?: { id: string }[]; nextPageToken?: string } | null = await get(`messages?${new URLSearchParams({ q, maxResults: '500', ...(next && { pageToken: next }) })}`, bearer)
        ids.push(...(page?.messages ?? []).map((m) => m.id))
        next = page?.nextPageToken
      }
    } catch (e) { if (e instanceof TooFast) return { found: 0, left: 1, total: 0, wait: 60 }; throw e }
    const known = db.prepare('SELECT 1 FROM inbox WHERE mail_id = ?')
    now.queue = ids.filter((id) => !known.get(`gmail:${id}`))
    now.total = now.queue.length
    now.began = began
  }
  let found = 0, wait = 0
  for (let n = 0; n < BATCH && now.queue?.length; n += AT_ONCE) {
    const some = now.queue.slice(0, AT_ONCE), minute = Date.now() - 60_000, recent = (now.read ?? []).filter((t) => t > minute)
    if (recent.length + some.length > A_MINUTE) { wait = Math.ceil((recent[AT_ONCE - 1] - minute) / 1000); break }
    now.read = [...recent, ...some.map(() => Date.now())]
    let mails: (Message | null)[]
    try { mails = await Promise.all(some.map((id) => get<Message>(`messages/${id}?format=full`, bearer))) }
    catch (e) { if (e instanceof TooFast) { wait = 60; break } throw e }
    // Disconnected, or connected to another mailbox, while Google was answering.
    if (!still(db, s)) return { found: 0, left: 0, total: 0, wait: 0 }
    found += takeMails(db, mails.flatMap((m) => { const mail = m && toMail(m); return mail ? { ...mail, box: email } : [] })).found
    now.queue = now.queue?.filter((id) => !some.includes(id))
  }
  if (still(db, s)?.auto) addKnown(db)
  const left = now.queue?.length ?? 0, total = now.total
  if (!left) {
    now.queue = undefined
    const box = still(db, s)
    if (box) change(db, { ...box, since: now.began, readAt: Date.now() })
  }
  return { found, left, total, wait }
}

const partsOf = (p: Part): Part[] => [p, ...(p.parts ?? []).flatMap(partsOf)]
/** Fetches the PDF attached to a mail that was read before. It is handed to the page and not kept. */
export async function attachedPdf(db: DatabaseSync, mailId: string): Promise<{ name: string; data: string }> {
  const all = saved(db), from = db.prepare('SELECT box FROM inbox WHERE mail_id = ?').get(mailId)?.box
  // Mails read by an earlier version do not say which mailbox they are in. There was only one then.
  const s = from ? all.find((b) => b.email === from) : all[0]
  if (!s) throw bad(from ? `Connect ${from} again to open this.` : 'Connect Gmail first.')
  const bearer = await token(db, s, liveOf(db, s.email)), path = `messages/${encodeURIComponent(mailId.replace(/^gmail:/, ''))}`
  const mail = await get<Message>(`${path}?format=full`, bearer)
  if (!mail) throw bad('That mail is no longer in this mailbox.')
  const part = partsOf(mail.payload).find((p) => /\.pdf$/i.test(p.filename ?? '') && p.body)
  const data = part?.body?.data ?? (part?.body?.attachmentId && (await get<{ data: string }>(`${path}/attachments/${encodeURIComponent(part.body.attachmentId)}`, bearer))?.data)
  if (!part || !data) throw bad('No PDF is attached to that mail. The bank may have put a link in it instead.')
  return { name: part.filename!, data: Buffer.from(data, 'base64url').toString('base64') }
}

/** Forgets one mailbox, and asks Google to end its permission. What was already added to the book stays. */
export async function disconnect(db: DatabaseSync, email: string): Promise<{ told: boolean }> {
  const all = saved(db), s = all.find((b) => b.email === email)
  save(db, all.filter((b) => b !== s))
  live.get(db)?.delete(email)
  if (!s) return { told: true }
  if (!s.refresh) return { told: false }
  return { told: await ask('https://oauth2.googleapis.com/revoke', form({ token: s.refresh })).then((r) => r.ok, () => false) }
}

/** Forgets every mailbox of a book that is about to be deleted. */
export async function disconnectAll(db: DatabaseSync) {
  await Promise.all(saved(db).map((b) => disconnect(db, b.email)))
}
