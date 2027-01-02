import type { DatabaseSync } from 'node:sqlite'
import { cardYear } from '../shared/cards.ts'
import { addDays, addMonths, addMonthsToDate, daysBetween, daysIn, today } from '../shared/dates.ts'
import { loanStatus } from '../shared/loan.ts'
import { findPattern } from '../shared/recurring.ts'
import { MONTHS } from '../shared/policies.ts'
import { guessGroup, GROUPS, notPlanned, TITLES } from '../shared/repeating.ts'
import type { IconName } from '../shared/icons.ts'
import type { Group } from '../shared/repeating.ts'
import type { Account, AppRow, Bill, BilledView, CardFacts, Category, CategoryKind, Due, DueGroup, ImportedFile, Line, Loan, MonthView, Planned, Policy, Setup, Transaction, YearView } from '../shared/types.ts'
import { mailboxes } from './gmail.ts'

type Row = Record<string, unknown>
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v))
const text = (v: unknown) => (v === null || v === undefined ? null : String(v))

/** How an entry counts. One that is not sorted yet counts by its direction. */
export const COUNTS_AS = "coalesce(c.kind, CASE WHEN t.amount > 0 THEN 'income' ELSE 'spend' END)"

/** The day an entry counts on. Income marked as early counts from the first of the next month when it comes in the last seven days of one. */
const COUNTED_ON = `CASE WHEN c.early = 1 AND c.kind = 'income' AND date(t.date, '+7 days') >= date(t.date, 'start of month', '+1 month')
  THEN date(t.date, 'start of month', '+1 month') ELSE t.date END`

/** Days of a month to show, stopping at today in a month that is not over. */
const daysSoFar = (m: string) => (m === today().slice(0, 7) ? Number(today().slice(8)) : daysIn(m))

/** Every account with what can honestly be said about its balance. */
export function accounts(db: DatabaseSync): Account[] {
  return (db.prepare(`
    SELECT a.*, count(t.id) AS n, coalesce(sum(t.amount), 0) AS moved, min(t.date) AS first, max(t.date) AS last_date,
      (SELECT max(statement_date) FROM bills b WHERE b.account_id = a.id) AS billed
    FROM accounts a LEFT JOIN transactions t ON t.account_id = a.id GROUP BY a.id ORDER BY a.closed, a.kind, a.name`).all() as Row[])
    .map((a) => {
      const opening = num(a.opening_balance)
      const since = a.billed ? db.prepare(`SELECT -coalesce(sum(t.amount), 0) AS n FROM transactions t
        LEFT JOIN categories c ON c.id = t.category_id
        WHERE t.account_id = ? AND t.date > ? AND coalesce(c.kind, 'spend') != 'moved'`).get(Number(a.id), String(a.billed)) as Row : null
      return {
        id: Number(a.id), name: String(a.name), kind: a.kind as Account['kind'], last4: text(a.last4),
        creditLimit: num(a.credit_limit), openingBalance: opening, closed: Boolean(a.closed),
        balance: opening === null ? null : opening + Number(a.moved),
        count: Number(a.n), first: text(a.first), lastDate: text(a.last_date), sinceBill: since ? Number(since.n) : null,
      }
    })
}

export function categories(db: DatabaseSync): Category[] {
  return (db.prepare(`SELECT c.*, count(t.id) AS n FROM categories c LEFT JOIN transactions t ON t.category_id = c.id
    GROUP BY c.id ORDER BY c.name`).all() as Row[])
    .map((c) => ({ id: Number(c.id), name: String(c.name), kind: c.kind as CategoryKind, monthlyLimit: num(c.monthly_limit), early: c.early === 1, icon: text(c.icon) as IconName | null, count: Number(c.n) }))
}

export function bills(db: DatabaseSync): Bill[] {
  const all = db.prepare('SELECT * FROM bills ORDER BY due_date DESC, id DESC').all() as Row[]
  // Money back on a purchase that became an EMI is not a payment of the bill.
  const payments = Map.groupBy(db.prepare(`SELECT t.account_id, t.date, t.amount FROM transactions t JOIN categories c ON c.id = t.category_id
    WHERE t.account_id IN (SELECT account_id FROM bills) AND t.amount > 0 AND c.kind = 'moved' AND ' ' || c.name NOT LIKE '% emi%' ORDER BY t.date, t.id`).all() as Row[], (p) => p.account_id)
  return all.map((b) => {
    const total = Number(b.total)
    // Payments between this statement and the next one go towards this bill.
    const next = all.filter((o) => o.account_id === b.account_id && o.statement_date && b.statement_date && String(o.statement_date) > String(b.statement_date))
      .map((o) => String(o.statement_date)).sort()[0] ?? '9999-12-31'
    let paid = 0
    let covered: string | null = null
    for (const p of b.statement_date ? payments.get(b.account_id) ?? [] : []) {
      if (String(p.date) <= String(b.statement_date) || String(p.date) > next) continue
      paid += Number(p.amount)
      if (paid >= total) covered ??= String(p.date)
    }
    return {
      id: Number(b.id), accountId: Number(b.account_id), statementDate: text(b.statement_date), dueDate: String(b.due_date),
      total, minimum: num(b.minimum), paidOn: text(b.paid_on) ?? covered, marked: b.paid_on !== null, paid: Math.min(paid, total),
    }
  })
}

/** What each open card costs, what it gives, and what was spent on it in its current year. */
export function cards(db: DatabaseSync): CardFacts[] {
  const spent = db.prepare(`SELECT -coalesce(sum(t.amount), 0) AS n FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
    WHERE t.account_id = ? AND t.date BETWEEN ? AND ? AND coalesce(c.kind, 'spend') != 'moved'`)
  const points = db.prepare(`SELECT p.*, (SELECT count(*) FROM card_uses u WHERE u.point_id = p.id AND u.date BETWEEN ? AND ?) AS used
    FROM card_points p WHERE p.account_id = ? ORDER BY p.id`)
  return (db.prepare("SELECT a.id, t.* FROM accounts a LEFT JOIN card_terms t ON t.account_id = a.id WHERE a.kind = 'card' AND a.closed = 0 ORDER BY a.name").all() as Row[]).map((c) => {
    const id = Number(c.id), feeOn = text(c.fee_on), { from, to } = cardYear(feeOn, today())
    return {
      accountId: id, fee: Number(c.fee ?? 0), feeOn, waiver: num(c.waiver), back: num(c.back), from, to, spent: Number(spent.get(id, from, to)!.n),
      points: (points.all(from, to, id) as Row[]).map((p) => ({ id: Number(p.id), side: p.side as 'good' | 'bad', text: String(p.text), perYear: num(p.per_year), used: Number(p.used) })),
    }
  })
}

export function loans(db: DatabaseSync): Loan[] {
  const payments = db.prepare('SELECT id, date, amount FROM loan_payments WHERE loan_id = ? ORDER BY date DESC')
  return (db.prepare('SELECT * FROM loans ORDER BY id').all() as Row[]).map((l) => ({
    id: Number(l.id), name: String(l.name), direction: l.direction as Loan['direction'], principal: Number(l.principal),
    rate: Number(l.rate), emi: num(l.emi), firstDue: String(l.first_due), accountId: num(l.account_id),
    why: text(l.why), rateType: text(l.rate_type) as Loan['rateType'], terms: text(l.terms), closeFee: num(l.close_fee), closeAfter: num(l.close_after),
    payments: (payments.all(Number(l.id)) as Row[]).map((p) => ({ id: Number(p.id), date: String(p.date), amount: Number(p.amount) })),
  }))
}

export function policies(db: DatabaseSync): Policy[] {
  return (db.prepare('SELECT * FROM policies ORDER BY due_on IS NULL, due_on, id').all() as Row[]).map((p) => ({
    id: Number(p.id), kind: p.kind as Policy['kind'], name: String(p.name), covers: text(p.covers), insurer: text(p.insurer), number: text(p.number),
    helpline: text(p.helpline), note: text(p.note), cover: num(p.cover), premium: Number(p.premium), every: p.every as Policy['every'],
    dueOn: text(p.due_on), endsOn: text(p.ends_on), accountId: num(p.account_id), whose: (text(p.whose) ?? 'mine') as Policy['whose'], nominee: text(p.nominee),
  }))
}

/** What the built-in groups are called in this book. */
export function groupNames(db: DatabaseSync): Record<DueGroup, string> {
  return { ...TITLES, ...Object.fromEntries(db.prepare('SELECT kind, name FROM group_names').all().map((r) => [r.kind, r.name])) }
}
/** Every group that a payment can be put in. */
export function groups(db: DatabaseSync): string[] {
  const names = groupNames(db), own = db.prepare('SELECT label FROM planned WHERE label IS NOT NULL UNION SELECT label FROM repeating WHERE label IS NOT NULL ORDER BY label').all()
  return [...new Set([...(Object.keys(GROUPS) as Group[]).map((k) => names[k]), ...own.map((r) => String(r.label))])]
}

/** Payments a person planned, each with the next one still to pay. One that shows up in the entries at the same price, from two days before to five days after, is taken as paid. */
export function planned(db: DatabaseSync): Planned[] {
  const match = db.prepare(`SELECT id FROM transactions WHERE amount = ? AND date BETWEEN date(?, '-2 days') AND date(?, '+5 days') AND (? IS NULL OR account_id = ?)
    ORDER BY abs(julianday(date) - julianday(?)), id`)
  const names = groupNames(db), taken = new Set<number>(), soon = addDays(today(), 2)
  return (db.prepare('SELECT * FROM planned ORDER BY due_on IS NULL, due_on, id').all() as Row[]).map((p) => {
    const every = p.every as Planned['every'], amount = Number(p.amount), account = num(p.account_id), ends = text(p.ends_on), first = text(p.due_on)
    let due = first
    for (let n = 1; due && due <= soon; n++) {
      const paid = (match.all(-amount, due, due, account, account, due) as Row[]).find((t) => !taken.has(Number(t.id)))
      if (!paid) break
      taken.add(Number(paid.id))
      due = MONTHS[every] ? addMonthsToDate(first!, n * MONTHS[every]) : null
    }
    return { id: Number(p.id), name: String(p.name), group: p.kind as Group, label: text(p.label) ?? names[p.kind as Group], amount, every, accountId: account, dueOn: due && ends && due > ends ? null : due, endsOn: ends, note: text(p.note) }
  })
}

/** Statements loaded so far, newest first, so a wrong one can be taken out again. */
export function imports(db: DatabaseSync): ImportedFile[] {
  return (db.prepare(`SELECT i.*, count(t.id) AS n FROM imports i LEFT JOIN transactions t ON t.import_id = i.id
    GROUP BY i.id ORDER BY i.id DESC`).all() as Row[])
    .map((i) => ({ id: Number(i.id), name: String(i.name), addedOn: String(i.added_on), count: Number(i.n) }))
}

export function setup(db: DatabaseSync, demo: boolean): Setup {
  const span = db.prepare('SELECT min(date) AS a, max(date) AS b FROM transactions').get() as Row
  const now = today().slice(0, 7)
  const months: string[] = []
  const last = span.b && String(span.b).slice(0, 7) > now ? String(span.b).slice(0, 7) : now
  for (let m = span.a ? String(span.a).slice(0, 7) : now; m <= last; m = addMonths(m, 1)) months.push(m)
  const known = { accounts: accounts(db), bills: bills(db), policies: policies(db), planned: planned(db), loans: loans(db) }
  return { ...known, categories: categories(db), cards: cards(db), groupNames: groupNames(db), groups: groups(db), imports: imports(db), today: today(), dues: dues(db, known), demo, waiting: Number(db.prepare("SELECT count(*) AS n FROM inbox WHERE state = 'new'").get()!.n), mail: mailboxes(db), months }
}

/** Totals by category for a range of dates. */
function lines(db: DatabaseSync, from: string, to: string) {
  return (db.prepare(`
    SELECT t.category_id AS id, coalesce(c.name, 'Not sorted yet') AS name, ${COUNTS_AS} AS kind,
      c.monthly_limit AS cap, sum(t.amount) AS total, count(*) AS n,
      sum(max(t.amount, 0)) AS came, sum(min(t.amount, 0)) AS went
    FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
    WHERE ${COUNTED_ON} BETWEEN ? AND ? GROUP BY t.category_id, kind`).all(from, to) as Row[])
    .map((r) => ({ id: num(r.id), name: String(r.name), kind: r.kind as CategoryKind, limit: num(r.cap), total: Number(r.total), n: Number(r.n), in: Number(r.came), out: -Number(r.went) }))
}

/** Running total of spending by day, stopping at today in a month that is not over. */
function pace(db: DatabaseSync, m: string): number[] {
  const byDay = new Map((db.prepare(`SELECT t.date, -sum(t.amount) AS n FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
    WHERE t.date BETWEEN ? AND ? AND ${COUNTS_AS} = 'spend' GROUP BY t.date`)
    .all(`${m}-01`, `${m}-${daysIn(m)}`) as Row[]).map((r) => [String(r.date), Number(r.n)]))
  let sum = 0
  return byDay.size ? Array.from({ length: daysSoFar(m) }, (_, i) => (sum += byDay.get(`${m}-${String(i + 1).padStart(2, '0')}`) ?? 0)) : []
}

/** What bank and cash accounts held at the end of each day. Accounts without an opening balance are left out. */
function bank(db: DatabaseSync, m: string): MonthView['bank'] {
  const known = "SELECT id FROM accounts WHERE kind != 'card' AND closed = 0 AND opening_balance IS NOT NULL"
  const start = db.prepare(`SELECT count(*) AS n, sum(opening_balance) AS opening,
    (SELECT coalesce(sum(amount), 0) FROM transactions WHERE date < ? AND account_id IN (${known})) AS moved FROM accounts WHERE id IN (${known})`).get(`${m}-01`) as Row
  if (!Number(start.n)) return []
  const rows = db.prepare(`SELECT date, amount, merchant FROM transactions WHERE date BETWEEN ? AND ? AND account_id IN (${known}) ORDER BY abs(amount) DESC`).all(`${m}-01`, `${m}-${daysIn(m)}`) as Row[]
  let balance = Number(start.opening) + Number(start.moved)
  return Array.from({ length: daysSoFar(m) }, (_, i) => {
    const mine = rows.filter((r) => Number(String(r.date).slice(8)) === i + 1)
    const came = mine.reduce((s, r) => s + Math.max(0, Number(r.amount)), 0), went = mine.reduce((s, r) => s - Math.min(0, Number(r.amount)), 0)
    return { balance: (balance += came - went), in: came, out: went, top: mine.length ? String(mine[0].merchant) : null }
  })
}

/** One month as a two sided ledger page. */
export function month(db: DatabaseSync, m: string): MonthView {
  const from = `${m}-01`
  const to = `${m}-${daysIn(m)}`
  const all = lines(db, from, to)
  const side = (kind: CategoryKind, sign: 1 | -1): Line[] => all.filter((l) => l.kind === kind)
    .map((l) => ({
      categoryId: l.id, name: l.name, count: l.n, limit: l.limit,
      // Borrowing is not income and selling an investment is not saving, so only one direction counts.
      total: kind === 'loan' || kind === 'invest' ? l.out : l.total * sign,
    }))
    .filter((l) => l.total !== 0).sort((a, b) => b.total - a.total)
  const spend = side('spend', -1)
  const used = new Set(spend.map((l) => l.categoryId))
  for (const c of categories(db)) {
    if (c.kind === 'spend' && c.monthlyLimit && !used.has(c.id)) spend.push({ categoryId: c.id, name: c.name, total: 0, count: 0, limit: c.monthlyLimit })
  }
  const income = side('income', 1)
  const loan = side('loan', -1)
  const invest = side('invest', -1)
  const moved = all.filter((l) => l.kind === 'moved').map((l) => ({ name: l.name, in: l.in, out: l.out }))
  for (const l of all) {
    if (l.kind === 'loan' && l.in) moved.push({ name: 'Borrowed', in: l.in, out: 0 })
    if (l.kind === 'invest' && l.in) moved.push({ name: 'Taken out of investments', in: l.in, out: 0 })
  }
  const sum = (ls: Line[]) => ls.reduce((s, l) => s + l.total, 0)
  const totals = { in: sum(income), spend: sum(spend), loan: sum(loan), invest: sum(invest), left: 0 }
  totals.left = totals.in - totals.spend - totals.loan - totals.invest
  const card = db.prepare(`SELECT count(*) AS n FROM transactions t JOIN accounts a ON a.id = t.account_id
    WHERE a.kind = 'card' AND t.date BETWEEN ? AND ?`).get(`${addMonths(m, -1)}-01`, to) as Row
  return {
    month: m, income, spend, loan, invest, moved, totals,
    uncategorised: all.filter((l) => l.id === null).reduce((s, l) => s + l.n, 0),
    hiddenCardSpend: Number(card.n) ? 0 : all.filter((l) => l.kind === 'moved' && /card/i.test(l.name)).reduce((s, l) => s + l.out, 0),
    pace: { now: pace(db, m), before: pace(db, addMonths(m, -1)) },
    bank: bank(db, m),
  }
}

/** Everything expected to be paid in the next 31 days, plus what is already late. `known` is what the book holds, read once for the whole page. */
function dues(db: DatabaseSync, known: Pick<Setup, 'accounts' | 'bills' | 'policies' | 'planned' | 'loans'>): Due[] {
  const now = today()
  const until = addDays(now, 31)
  const title = groupNames(db), names = new Map(known.accounts.map((a) => [a.id, a.name]))
  const cards = new Set(known.accounts.filter((a) => a.kind === 'card').map((a) => a.id))
  const out: Due[] = known.bills.filter((b) => !b.paidOn && b.dueDate <= until)
    .map((b) => ({ date: b.dueDate, name: `${names.get(b.accountId)} bill`, amount: b.total - b.paid, kind: 'bill', group: 'card', label: title.card, accountId: b.accountId, id: b.id, onCard: false }))
  for (const l of known.loans) {
    if (l.direction !== 'borrowed' || !l.emi) continue
    const { next } = loanStatus({ ...l, emi: l.emi }, l.payments, addDays(now, -1))
    if (next && next.date <= until) out.push({ ...next, name: l.name, kind: 'loan', group: 'loan', label: title.loan, accountId: l.accountId, id: l.id, onCard: cards.has(l.accountId ?? 0) })
  }
  const premiums = known.policies.filter((p) => p.dueOn && p.dueOn <= until && (!p.endsOn || p.dueOn <= p.endsOn))
  for (const p of premiums) out.push({ date: p.dueOn!, name: p.name, amount: p.premium, kind: 'policy', group: 'policy', label: title.policy, accountId: p.accountId, id: p.id, onCard: cards.has(p.accountId ?? 0) })
  for (const p of known.planned) if (p.dueOn && p.dueOn <= until) out.push({ date: p.dueOn, name: p.name, amount: p.amount, kind: 'planned', group: p.group, label: p.label, accountId: p.accountId, id: p.id, onCard: cards.has(p.accountId ?? 0) })
  for (const a of notPlanned(apps(db), known.planned)) {
    // A premium on autopay is also found as a repeating charge. It is one payment.
    const premium = premiums.some((p) => p.premium === a.usual && Math.abs(daysBetween(p.dueOn!, a.next)) <= 5 && (p.accountId === null || p.accountId === a.accountId))
    if (a.active && !premium && a.next >= now && a.next <= until) {
      out.push({ date: a.next, name: a.merchant, amount: a.usual, kind: 'app', group: a.group, label: a.label, accountId: a.accountId, id: null, onCard: cards.has(a.accountId) })
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date))
}

/** Twelve months side by side, from January or from any other first month, such as April for an Indian tax year. */
export function year(db: DatabaseSync, y: string, first = 1): YearView {
  const byCategory = new Map<string, YearView['categories'][number]>()
  const months = Array.from({ length: 12 }, (_, i) => {
    const m = addMonths(`${y}-${String(first).padStart(2, '0')}`, i)
    const all = lines(db, `${m}-01`, `${m}-${daysIn(m)}`)
    const row = { month: m, in: 0, spend: 0, loan: 0, invest: 0, hasData: all.length > 0 }
    for (const l of all) {
      if (l.kind === 'income') row.in += l.total
      if (l.kind === 'loan') row.loan += l.out
      if (l.kind === 'invest') row.invest += l.out
      if (l.kind !== 'spend') continue
      row.spend -= l.total
      const c = byCategory.get(l.name) ?? { name: l.name, categoryId: l.id, months: Array(12).fill(0), total: 0 }
      c.months[i] -= l.total
      c.total -= l.total
      byCategory.set(l.name, c)
    }
    return row
  })
  return { year: y, label: first === 1 ? y : `${y}-${String(Number(y) + 1).slice(2)}`, months, categories: [...byCategory.values()].sort((a, b) => b.total - a.total) }
}

/** Which app or service charges which card or account on a schedule. */
export function apps(db: DatabaseSync): AppRow[] {
  const now = today()
  const rows = db.prepare(`
    SELECT t.merchant, t.account_id, t.category_id, t.date, -t.amount AS amount, c.name AS category, c.kind, r.kind AS chosen, r.label FROM transactions t
    LEFT JOIN categories c ON c.id = t.category_id LEFT JOIN repeating r ON r.merchant = t.merchant
    WHERE t.amount < 0 AND coalesce(c.kind, 'spend') IN ('spend', 'invest') ORDER BY t.date`).all() as Row[]
  const names = groupNames(db), groups = new Map<string, Row[]>()
  for (const r of rows) {
    const key = `${r.account_id}|${r.merchant}`
    const group = groups.get(key)
    if (group) group.push(r)
    else groups.set(key, [r])
  }
  const out: AppRow[] = []
  for (const g of groups.values()) {
    const pattern = findPattern(g.map((r) => ({ date: String(r.date), amount: Number(r.amount) })), now)
    if (!pattern) continue
    const latest = g.at(-1)!
    const group = (text(latest.chosen) ?? guessGroup(String(latest.merchant), text(latest.category), text(latest.kind) as CategoryKind | null)) as Group
    out.push({
      merchant: String(latest.merchant), accountId: Number(latest.account_id), categoryId: num(latest.category_id), ...pattern,
      group, label: text(latest.label) ?? names[group],
      paidThisYear: g.filter((r) => String(r.date) > addDays(now, -365)).reduce((s, r) => s + Number(r.amount), 0),
    })
  }
  return out.sort((a, b) => Number(b.active) - Number(a.active) || b.paidThisYear - a.paidThisYear)
}

const entry = (r: Row): Transaction => ({
  id: Number(r.id), accountId: Number(r.account_id), date: String(r.date), description: String(r.description), merchant: String(r.merchant),
  amount: Number(r.amount), categoryId: num(r.category_id), note: text(r.note), manual: String(r.fingerprint).startsWith('manual:'),
})

/** What one card bill is made of, or with no bill, what was bought since the last one. Null when the dates are not known. */
export function billed(db: DatabaseSync, accountId: number, billId: number | null): BilledView | null {
  const mine = db.prepare('SELECT id, statement_date AS date FROM bills WHERE account_id = ? AND statement_date IS NOT NULL ORDER BY statement_date DESC').all(accountId) as Row[]
  const at = billId === null ? -1 : mine.findIndex((b) => Number(b.id) === billId)
  if (!mine.length || (billId !== null && at < 0)) return null
  const to = billId === null ? '9999-12-31' : String(mine[at].date)
  // The first bill has none before it, so it is taken to cover the month up to its date.
  const after = mine[at + 1] ? String(mine[at + 1].date) : addMonthsToDate(to, -1)
  const rows = db.prepare(`SELECT t.*, c.name AS category FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
    WHERE t.account_id = ? AND t.date > ? AND t.date <= ? AND coalesce(c.kind, 'spend') != 'moved' ORDER BY t.date DESC, t.id DESC`).all(accountId, after, to) as Row[]
  const totals = new Map<string, number>()
  for (const r of rows) totals.set(text(r.category) ?? 'Not sorted yet', (totals.get(text(r.category) ?? 'Not sorted yet') ?? 0) - Number(r.amount))
  return {
    from: addDays(after, 1), to: billId === null ? today() : to, total: rows.reduce((s, r) => s - Number(r.amount), 0),
    categories: [...totals].map(([name, total]) => ({ name, total })).sort((x, y) => y.total - x.total), rows: rows.map(entry),
  }
}

export interface Filter { month?: string; account?: number; category?: number | 'none'; q?: string; offset?: number }

/** Searches transactions, with totals for everything that matches. */
export function transactions(db: DatabaseSync, f: Filter) {
  const where: string[] = ['1 = 1']
  const values: (string | number)[] = []
  const add = (sql: string, ...v: (string | number)[]) => { where.push(sql); values.push(...v) }
  // One category in one month is what a line of the month page opens, so both count the same way.
  if (f.month && typeof f.category === 'number') add(`id IN (SELECT t.id FROM transactions t JOIN categories c ON c.id = t.category_id WHERE ${COUNTED_ON} LIKE ?)`, `${f.month}%`)
  else if (f.month) add('date LIKE ?', `${f.month}%`)
  if (f.account) add('account_id = ?', f.account)
  if (f.category === 'none') add('category_id IS NULL')
  else if (f.category) add('category_id = ?', f.category)
  if (f.q) {
    const like = `%${f.q.replace(/[\\%_]/g, '\\$&')}%`
    const amount = Number(f.q.replace(/[₹,\s]/g, ''))
    if (f.q.trim() && Number.isFinite(amount)) add(`(description LIKE ? ESCAPE '\\' OR abs(amount) = ?)`, like, Math.round(amount * 100))
    else add(`(description LIKE ? ESCAPE '\\' OR merchant LIKE ? ESCAPE '\\' OR note LIKE ? ESCAPE '\\')`, like, like, like)
  }
  const sql = where.join(' AND ')
  const total = db.prepare(`SELECT count(*) AS n, coalesce(sum(max(amount, 0)), 0) AS came, coalesce(-sum(min(amount, 0)), 0) AS went FROM transactions WHERE ${sql}`).get(...values) as Row
  const rows = db.prepare(`SELECT * FROM transactions WHERE ${sql} ORDER BY date DESC, id DESC LIMIT 100 OFFSET ?`).all(...values, f.offset ?? 0) as Row[]
  return {
    count: Number(total.n), in: Number(total.came), out: Number(total.went),
    rows: rows.map(entry),
  }
}
