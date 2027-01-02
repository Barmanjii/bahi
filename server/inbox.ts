import type { DatabaseSync } from 'node:sqlite'
import { guessCategory } from '../shared/icons.ts'
import { merchantOf } from '../shared/merchant.ts'
import type { InboxItem } from '../shared/types.ts'
import { atomically } from './db.ts'
import { billFinder, closeBill } from './bills.ts'
import { readMail, referenceIn } from './mail.ts'
import type { Mail } from './mail.ts'

type Row = Record<string, unknown>
const num = (v: unknown) => (v === null ? null : Number(v))
const text = (v: unknown) => (v === null ? null : String(v))

/** The account with these last four digits, or the one the person chose for them before. */
function accountFor(db: DatabaseSync, last4: string | null) {
  if (!last4) return null
  if (last4.length < 4) {
    const ends = db.prepare('SELECT id FROM accounts WHERE last4 LIKE ? AND closed = 0').all(`%${last4}`)
    if (ends.length === 1) return Number(ends[0].id)
  }
  const found = db.prepare('SELECT id FROM accounts WHERE last4 = ? ORDER BY closed, id').get(last4)
    ?? db.prepare('SELECT account_id AS id FROM inbox WHERE last4 = ? AND account_id IS NOT NULL ORDER BY id DESC').get(last4)
  return found ? Number(found.id) : null
}

/**
 * Finds the same payment told another way: by a mail and an SMS, or by mails in two mailboxes. The UPI reference settles it when both have
 * one. Without it, the account, amount and day have to agree, and between two mailboxes the wording too. Each way is counted by itself, so
 * two equal payments on a day stay two.
 */
function twinFinder(db: DatabaseSync) {
  const exact = db.prepare("SELECT id FROM inbox WHERE kind = 'entry' AND ref = ? AND amount = ? ORDER BY state = 'skipped', id")
  const alike = db.prepare(`SELECT id, iif(mail_id LIKE 'gmail:%', coalesce(box, ''), NULL) AS box, date, description FROM inbox WHERE kind = 'entry' AND amount = ? AND date BETWEEN date(?, '-1 day') AND date(?, '+1 day')
    AND (ref IS NULL OR ? IS NULL) AND (account_id = ? OR last4 LIKE '%' || ? OR ? LIKE '%' || last4) ORDER BY state = 'skipped', id`)
  return (box: string | null, e: { amount: number; date: string; description: string }, last4: string | null, account: number | null, ref: string | null): number | null => {
    const same = ref && exact.get(ref, e.amount)
    if (same) return Number(same.id)
    const ways = Map.groupBy(alike.all(e.amount, e.date, e.date, ref, account, last4, last4), (r) => r.box), own = ways.get(box) ?? []
    for (const [other, rows] of ways) {
      if (other === box) continue
      const fits = (r: Row) => other === null || box === null || (r.date === e.date && r.description === e.description)
      const theirs = rows.filter(fits)
      if (theirs.length > own.filter(fits).length) return Number(theirs[0].id)
    }
    return null
  }
}

/** Reads mails into the inbox. Only what was found is kept, never the mail itself, and a mail read before is left alone. */
export function takeMails(db: DatabaseSync, mails: Mail[]) {
  const known = db.prepare('SELECT 1 FROM inbox WHERE mail_id = ?')
  const add = db.prepare(`INSERT INTO inbox (mail_id, kind, state, sender, subject, received_on, last4, account_id, date, description, amount, minimum, due_on, proven, ref, box)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  const twin = twinFinder(db), surer = db.prepare('UPDATE inbox SET proven = max(coalesce(proven, 0), ?), account_id = coalesce(account_id, ?) WHERE id = ?')
  return atomically(db, () => {
    let found = 0
    for (const mail of mails) {
      const r = known.get(mail.id) ? null : readMail(mail)
      if (!r) continue
      const entry = r.kind === 'entry' ? r : null, bill = r.kind === 'bill' ? r : null
      const account = accountFor(db, r.last4), ref = entry && referenceIn(mail.text)
      const told = entry && twin(mail.id.startsWith('gmail:') ? mail.box ?? '' : null, entry, r.last4, account, ref)
      // Kept as skipped, so it is not read again and counts as used.
      add.run(mail.id, r.kind, told ? 'skipped' : 'new', mail.from.slice(0, 200), mail.subject.slice(0, 200), mail.date, r.last4, account,
        entry?.date ?? null, entry?.description ?? null, entry?.amount ?? bill?.total ?? null, bill?.minimum ?? null, bill?.dueOn ?? null, mail.proven ? 1 : 0, ref, mail.box ?? null)
      if (told) surer.run(mail.proven ? 1 : 0, account, told)
      else found++
    }
    return { found }
  })
}

/** What is waiting to be checked, with a guess at the category and whether a statement already brought it. */
export function inbox(db: DatabaseSync): InboxItem[] {
  const sorted = db.prepare(`SELECT coalesce((SELECT category_id FROM rules WHERE merchant = ?),
    (SELECT category_id FROM transactions WHERE merchant = ? AND category_id IS NOT NULL ORDER BY date DESC, id DESC LIMIT 1)) AS id`)
  const categories = new Map(db.prepare('SELECT id, name FROM categories').all().map((c) => [String(c.name), Number(c.id)])), names = [...categories.keys()]
  const guess = (r: Row, who: string) => categories.get(r.description === 'PAYMENT RECEIVED' ? 'Card bills' : guessCategory(who, names) ?? '') ?? null
  const same = db.prepare(`SELECT id FROM transactions WHERE account_id = ? AND amount = ? AND date BETWEEN date(?, '-1 day') AND date(?, '+4 days')
    AND id NOT IN (SELECT transaction_id FROM inbox WHERE transaction_id IS NOT NULL) ORDER BY abs(julianday(date) - julianday(?)), id`)
  const billed = db.prepare('SELECT id FROM bills WHERE account_id = ? AND due_date = ?')
  const taken = new Set<number>(), paying = billFinder(db), cards = new Map(db.prepare('SELECT id, name FROM accounts').all().map((a) => [Number(a.id), String(a.name)]))
  return (db.prepare("SELECT * FROM inbox WHERE state = 'new' ORDER BY coalesce(date, received_on) DESC, id DESC").all() as Row[]).map((r) => {
    const who = r.description === null ? null : merchantOf(String(r.description)), account = num(r.account_id) ?? accountFor(db, text(r.last4))
    let have: number | null = null
    if (account !== null && r.kind === 'entry') {
      const day = String(r.date)
      have = (same.all(account, Number(r.amount), day, day, day) as Row[]).map((t) => Number(t.id)).find((t) => !taken.has(t)) ?? null
      if (have) taken.add(have)
    } else if (account !== null && r.kind === 'bill') have = num(billed.get(account, String(r.due_on))?.id ?? null)
    const usual = who === null ? null : num(sorted.get(who, who)!.id)
    const pays = have === null && account !== null && r.kind === 'entry' ? paying(account, String(r.date), Number(r.amount), usual) : null
    return {
      pays: pays && { id: pays.id, card: cards.get(pays.accountId)! },
      id: Number(r.id), kind: r.kind as InboxItem['kind'], sender: String(r.sender), subject: String(r.subject), receivedOn: String(r.received_on),
      last4: text(r.last4), accountId: account, date: text(r.date), who, description: text(r.description), amount: num(r.amount),
      minimum: num(r.minimum), dueOn: text(r.due_on), have, proven: r.proven === 1, attached: r.kind !== 'entry' && String(r.mail_id).startsWith('gmail:'),
      categoryId: pays ? categories.get('Card bills') ?? null : who === null ? null : usual ?? guess(r, who),
    }
  })
}

/** Writes the chosen mails into the book. One that is already there is only tied to its entry, unless `again` says it is a different payment. */
export function addFromInbox(db: DatabaseSync, chosen: { id: number; categoryId: number | null; again: boolean }[]) {
  const waiting = new Map(inbox(db).map((i) => [i.id, i]))
  const mailId = db.prepare('SELECT mail_id FROM inbox WHERE id = ?')
  const entry = db.prepare('INSERT INTO transactions (account_id, date, description, merchant, amount, category_id, fingerprint) VALUES (?, ?, ?, ?, ?, ?, ?)')
  const billed = db.prepare('SELECT 1 FROM bills WHERE account_id = ? AND due_date = ?')
  const bill = db.prepare('INSERT INTO bills (account_id, statement_date, due_date, total, minimum) VALUES (?, ?, ?, ?, ?)')
  const done = db.prepare("UPDATE inbox SET state = 'added', transaction_id = ? WHERE id = ?")
  return atomically(db, () => {
    let added = 0
    for (const { id, categoryId, again } of chosen) {
      const i = waiting.get(id)
      // The same one named twice is written once.
      waiting.delete(id)
      if (!i || i.accountId === null || i.kind === 'unread') continue
      if (i.have !== null && !again) { done.run(i.kind === 'entry' ? i.have : null, id); continue }
      // A statement and its reminder can arrive together, and are one bill.
      if (i.kind === 'bill' && !again && billed.get(i.accountId, i.dueOn)) { done.run(null, id); continue }
      if (i.kind === 'bill') { bill.run(i.accountId, i.receivedOn, i.dueOn, i.amount, i.minimum); done.run(null, id) }
      else done.run(Number(entry.run(i.accountId, i.date, i.description, i.who, i.amount, categoryId, `mail:${mailId.get(id)!.mail_id}`).lastInsertRowid), id)
      if (i.pays && categoryId === i.categoryId) closeBill(db, i.pays.id, i.date!)
      added++
    }
    return { added }
  })
}

/** Remembers which account some last four digits belong to, for the mails waiting now and the ones to come. */
export function chooseAccount(db: DatabaseSync, last4: string, account: number) {
  atomically(db, () => {
    if (last4.length === 4) db.prepare('UPDATE accounts SET last4 = ? WHERE id = ? AND last4 IS NULL').run(last4, account)
    db.prepare("UPDATE inbox SET account_id = ? WHERE last4 = ? AND state = 'new'").run(account, last4)
  })
}
