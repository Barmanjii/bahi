import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { isDate, today } from '../shared/dates.ts'
import { merchantOf } from '../shared/merchant.ts'
import type { CategoryKind, ImportPreview, Mapping } from '../shared/types.ts'
import { atomically } from './db.ts'

/** Splits CSV text into rows, honouring quotes, commas, semicolons and tabs. */
export function parseCsv(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, '')
  const sample = clean.split('\n').slice(0, 30).join('\n')
  const separator = [',', '\t', ';'].sort((a, b) => sample.split(b).length - sample.split(a).length)[0]
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < clean.length; i++) {
    const c = clean[i]
    if (quoted) {
      if (c !== '"') cell += c
      else if (clean[i + 1] === '"') { cell += '"'; i++ }
      else quoted = false
    } else if (c === '"' && cell.trim() === '') { quoted = true; cell = '' }
    else if (c === separator) { row.push(cell.trim()); cell = '' }
    else if (c === '\n') { row.push(cell.trim()); rows.push(row); row = []; cell = '' }
    else if (c !== '\r') cell += c
  }
  row.push(cell.trim())
  rows.push(row)
  return rows.filter((r) => r.some(Boolean))
}

const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ')

/** Reads the date styles Indian banks use. Day always comes before month. */
export function readDate(value: string): string | null {
  const v = value.trim()
  let m = v.match(/^(\d{4})-(\d\d)-(\d\d)/)
  let out = m && `${m[1]}-${m[2]}-${m[3]}`
  if (!out && (m = v.match(/^(\d{1,2})[/\-. ](\d{1,2}|[a-z]{3,9})[/\-., ]+(\d{4}|\d\d)\b/i))) {
    const month = /^\d/.test(m[2]) ? Number(m[2]) : MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1
    out = `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${String(month).padStart(2, '0')}-${m[1].padStart(2, '0')}`
  }
  return isDate(out) ? out : null
}

/** Reads an amount into paise. Understands 1,23,456.78, (500), 500 Dr and a rupee sign. */
export function readAmount(value: string): number | null {
  const v = value.trim()
  if (!v || v === '-') return null
  const digits = v.replace(/₹|rs\.?|inr|,|\s|\(|\)|[cd]r\.?$/gi, '')
  if (!/^[+-]?\d*\.?\d+$/.test(digits)) return null
  const n = Math.round(Number(digits) * 100)
  return /^\(.*\)$/.test(v) || /dr\.?$/i.test(v) ? -Math.abs(n) : n
}

/** Guesses which column is which from the headings. */
export function guessMapping(columns: string[]): Mapping {
  const find = (...tests: RegExp[]) => {
    for (const t of tests) { const i = columns.findIndex((c) => t.test(c)); if (i >= 0) return i }
    return null
  }
  const debit = find(/withdraw|debit|\bdr\b/i)
  const credit = find(/deposit|credit|\bcr\b/i)
  const both = debit !== null && credit !== null && debit !== credit
  return {
    date: find(/^(transaction |txn |tran )?date/i, /date/i) ?? 0,
    description: find(/narration|description|particular|details|remark|merchant/i) ?? 1,
    amount: both ? null : find(/amount/i),
    debit: both ? debit : null, credit: both ? credit : null,
    account: find(/^account( name)?$/i, /^(credit )?card( name)?$/i), category: find(/^category$/i), flip: false,
  }
}

/** Turns statement text into rows ready to check, listing every line it could not read. */
export function readStatement(text: string, chosen?: Mapping): ImportPreview {
  const all = parseCsv(text)
  const at = Math.max(0, all.findIndex((r) => r.some((c) => /date/i.test(c)) && r.some((c) => /amount|debit|credit|withdraw|deposit/i.test(c))))
  const columns = all[at] ?? []
  const mapping = chosen ?? guessMapping(columns)
  const rows: ImportPreview['rows'] = []
  const skipped: ImportPreview['skipped'] = []
  all.slice(at + 1).forEach((r, i) => {
    const line = at + i + 2
    const date = readDate(r[mapping.date] ?? '')
    let amount: number | null
    if (mapping.amount !== null) amount = readAmount(r[mapping.amount] ?? '')
    else {
      const out = readAmount(r[mapping.debit ?? -1] ?? '')
      const into = readAmount(r[mapping.credit ?? -1] ?? '')
      amount = out === null && into === null ? null : Math.abs(into ?? 0) - Math.abs(out ?? 0)
    }
    if (!date || amount === null) return void skipped.push({ line, why: date ? 'no amount' : 'no date' })
    if (amount === 0) return void skipped.push({ line, why: 'amount is zero' })
    rows.push({
      date, amount: mapping.flip ? -amount : amount,
      description: (r[mapping.description] ?? '').replace(/\s+/g, ' ') || 'No description',
      account: mapping.account === null ? null : r[mapping.account] || null,
      category: mapping.category === null ? null : r[mapping.category] || null,
    })
  })
  return { columns, mapping, rows, total: rows.length, skipped, cards: mapping.account !== null && /card/i.test(columns[mapping.account] ?? '') }
}

const endsWith = (name: string) => name.match(/(?:^|[^\d])(\d{4})\)?$/)?.[1] ?? null
/** Finds the account a file means, by its name or else by the last four digits that the name ends with. `cards` is true when the file calls them cards. */
export function accountFinder(db: DatabaseSync, cards: boolean): (name: string) => { id: number; name: string } | null {
  const all = db.prepare('SELECT id, name, kind, last4 FROM accounts').all().map((a) => ({ id: Number(a.id), name: String(a.name), kind: a.kind, last4: a.last4 }))
  return (name) => {
    const named = all.find((a) => a.name.toLowerCase() === name.toLowerCase()), last4 = endsWith(name)
    const same = named || !last4 ? [] : all.filter((a) => a.last4 === last4 && (!cards || a.kind === 'card'))
    // Two accounts can end in the same digits, and then a guess could be wrong.
    return named ?? (same.length === 1 ? same[0] : null)
  }
}
const kindOf = (name: string, cards: boolean) => (cards || /card/i.test(name) ? 'card' as const : 'bank' as const)

/** What a file would add besides its entries: which accounts it means, and categories that are not in the book yet. */
export function aboutFile(db: DatabaseSync, { rows, cards }: Pick<ImportPreview, 'rows' | 'cards'>) {
  const find = accountFinder(db, cards), known = new Set(db.prepare('SELECT name FROM categories').all().map((c) => String(c.name).toLowerCase()))
  const names = (all: (string | null)[]) => [...new Map(all.filter((n) => n !== null).map((n) => [n.toLowerCase(), n])).values()]
  return {
    accounts: names(rows.map((r) => r.account)).map((name) => ({ name, is: find(name)?.name ?? null, kind: kindOf(name, cards) })),
    newCategories: names(rows.map((r) => r.category)).filter((n) => !known.has(n.toLowerCase())).map((name) => ({ name, kind: guessKind(name) })),
  }
}

const LOAN_COLUMNS = {
  name: /^(loan|name|loan name|lender)$/i, principal: /principal|borrowed|loan amount/i, rate: /rate|interest/i, emi: /^emi( amount)?$|instal?lment amount/i,
  months: /months|tenure/i, firstDue: /first.*(emi|due|date|instal)/i, account: /account|paid from|^card$/i, why: /^why$|purpose|^for$/i,
}

/** Reads a file of loans, one on each line, into the fields that the loan form sends. The account is still a name. */
export function readLoans(text: string): { line: number; loan: Record<string, unknown>; account: string | null }[] {
  const all = parseCsv(text), is = Object.entries(LOAN_COLUMNS)
  const at = all.findIndex((r) => r.some((c) => LOAN_COLUMNS.principal.test(c)) && r.some((c) => LOAN_COLUMNS.firstDue.test(c)))
  if (at < 0) return []
  const column = Object.fromEntries(is.map(([key, heading]) => [key, all[at].findIndex((c) => heading.test(c))]))
  return all.slice(at + 1).map((r, i) => {
    const cell = (key: keyof typeof LOAN_COLUMNS) => r[column[key]] || null
    const number = (value: string | null) => (value === null ? null : Number(value.replace(/[%,\s]|months?/gi, '')))
    const money = (value: string | null) => (value === null ? null : readAmount(value) ?? NaN)
    return {
      line: at + i + 2, account: cell('account'),
      loan: { name: cell('name'), direction: 'borrowed', principal: money(cell('principal')), rate: number(cell('rate')), emi: money(cell('emi')), months: number(cell('months')), firstDue: readDate(cell('firstDue') ?? ''), why: cell('why') },
    }
  })
}

/** Best guess at how a category from another tool should count. */
export function guessKind(name: string): CategoryKind {
  // The instalments are what is paid, so the purchase itself is not counted on top of them.
  if (/(?:bought|purchase|convert|shopping).*\bemis?\b|\bemi (?:purchase|conversion|booking)/i.test(name)) return 'moved'
  // Before salary, so a loan or an advance against it is not taken for income.
  if (/\bloans?\b|\bemis?\b/i.test(name)) return 'loan'
  if (/salary|income|interest earned/i.test(name)) return 'income'
  if (/card (?:bill|payment)|own transfer|self transfer|friend|lent/i.test(name)) return 'moved'
  if (/invest|sip|mutual/i.test(name)) return 'invest'
  return 'spend'
}

/**
 * Saves rows. The fingerprint counts repeats within the file, so two equal
 * charges on one day are both kept while loading the same file again adds nothing.
 */
export function saveRows(db: DatabaseSync, rows: ImportPreview['rows'], fallbackAccount: number | null, file?: string, cards = false) {
  const find = accountFinder(db, cards), accounts = new Map<string, number>()
  const categories = new Map(db.prepare('SELECT id, name FROM categories').all().map((c) => [String(c.name).toLowerCase(), Number(c.id)]))
  const rules = new Map(db.prepare('SELECT merchant, category_id FROM rules').all().map((r) => [String(r.merchant), Number(r.category_id)]))
  const seen = new Map<string, number>()
  const insert = db.prepare(`INSERT OR IGNORE INTO transactions
    (account_id, date, description, merchant, amount, category_id, fingerprint, import_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
  const known = db.prepare('SELECT 1 FROM transactions WHERE fingerprint = ?')
  // An entry that a mail brought is the same payment as the statement's line, which can be dated a few days later.
  const fromMail = db.prepare(`UPDATE transactions SET fingerprint = ? WHERE id = (SELECT id FROM transactions WHERE account_id = ? AND amount = ?
    AND fingerprint LIKE 'mail:%' AND date BETWEEN date(?, '-4 days') AND date(?, '+1 day') ORDER BY abs(julianday(date) - julianday(?)), id LIMIT 1)`)
  return atomically(db, () => {
    let added = 0
    const batch = file ? Number(db.prepare('INSERT INTO imports (name, added_on) VALUES (?, ?)').run(file, today()).lastInsertRowid) : null
    for (const r of rows) {
      let account = fallbackAccount
      if (r.account) {
        const key = r.account.toLowerCase()
        if (!accounts.has(key)) {
          accounts.set(key, find(r.account)?.id ?? Number(db.prepare('INSERT INTO accounts (name, kind, last4) VALUES (?, ?, ?)').run(r.account, kindOf(r.account, cards), endsWith(r.account)).lastInsertRowid))
        }
        account = accounts.get(key)!
      }
      if (account === null) throw new Error('Choose the account these rows belong to.')
      const merchant = merchantOf(r.description)
      let category = rules.get(merchant) ?? null
      if (r.category) {
        const key = r.category.toLowerCase()
        if (!categories.has(key)) {
          categories.set(key, Number(db.prepare('INSERT INTO categories (name, kind) VALUES (?, ?)').run(r.category, guessKind(r.category)).lastInsertRowid))
        }
        category = categories.get(key)!
      }
      const base = [account, r.date, r.amount, r.description.toLowerCase()].join('|')
      const nth = (seen.get(base) ?? 0) + 1
      seen.set(base, nth)
      const fingerprint = createHash('sha256').update(`${base}|${nth}`).digest('hex')
      if (!known.get(fingerprint) && fromMail.run(fingerprint, account, r.amount, r.date, r.date, r.date).changes) continue
      added += Number(insert.run(account, r.date, r.description, merchant, r.amount, category, fingerprint, batch).changes)
    }
    if (batch && !added) db.prepare('DELETE FROM imports WHERE id = ?').run(batch)
    return { added, already: rows.length - added }
  })
}
