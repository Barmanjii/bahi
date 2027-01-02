import { createHash, randomUUID } from 'node:crypto'
import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { addMonthsToDate, isDate, today } from '../shared/dates.ts'
import { emiFor } from '../shared/loan.ts'
import { MONTHS } from '../shared/policies.ts'
import { merchantOf } from '../shared/merchant.ts'
import type { LoanLine, Mapping, PolicyEvery } from '../shared/types.ts'
import { ICONS } from '../shared/icons.ts'
import { GROUPS, guessGroup } from '../shared/repeating.ts'
import type { Group } from '../shared/repeating.ts'
import { ADDED_IN, addStarterCategories, atomically, readSetting, TABLES, VERSION } from './db.ts'
import { bad, protect, readBody, readText } from './http.ts'
import type { Body } from './http.ts'
import { attachedPdf, disconnect, disconnectAll, readGmail, setAuto, startConnect } from './gmail.ts'
import { aboutFile, accountFinder, readLoans, readStatement, saveRows } from './importer.ts'
import { addFromInbox, chooseAccount, inbox, takeMails } from './inbox.ts'
import { messagesIn } from './mail.ts'
import { patterns, pickCut } from './patterns.ts'
import * as views from './views.ts'

type Row = Record<string, unknown>

/** Reads fields from a request body, refusing anything of the wrong shape. */
const read = {
  text: readText,
  money(b: Body, key: string, label: string): number {
    if (!Number.isSafeInteger(b[key])) throw bad(`${label} needs an amount.`)
    return b[key] as number
  },
  positive(b: Body, key: string, label: string): number {
    const v = read.money(b, key, label)
    if (v <= 0) throw bad(`${label} must be more than zero.`)
    return v
  },
  date(b: Body, key: string, label: string): string {
    if (!isDate(b[key])) throw bad(`${label} needs a real date.`)
    return b[key] as string
  },
  oneOf<T extends string>(b: Body, key: string, options: readonly T[], label: string): T {
    if (!options.includes(b[key] as T)) throw bad(`${label} is not one of the choices.`)
    return b[key] as T
  },
  id(b: Body, key: string, label: string): number {
    if (!Number.isSafeInteger(b[key])) throw bad(`Choose ${label}.`)
    return b[key] as number
  },
}

/** Uses a reader only when the field was filled in. */
const maybe = <T>(b: Body, key: string, reader: () => T): T | null => (b[key] === null || b[key] === undefined || b[key] === '' ? null : reader())

/** Builds the API around one book. It answers under /api, or under /api/book/<id> when it is on a shelf. */
export function buildApp(db: DatabaseSync, demo: boolean, id = 'bahi'): Hono {
  const app = new Hono({ getPath: (r) => new URL(r.url).pathname.replace(/^\/api\/book\/[^/]+/, '/api') })
  const run = (sql: string, ...v: SQLInputValue[]) => {
    const { changes } = db.prepare(sql).run(...v)
    if (!changes) throw new HTTPException(404, { message: 'That entry is no longer there. Reload the page.' })
  }

  protect(app)
  const idOf = (c: { req: { param(k: string): string | undefined } }) => Number(c.req.param('id'))

  app.get('/api/setup', (c) => c.json(views.setup(db, demo)))
  app.get('/api/apps', (c) => c.json(views.apps(db)))
  /** The kind and own name of the group that was asked for. A built-in one has no own name, and blank picks one from the payment's name. */
  const groupOf = (b: Body, name: string, before?: Group): [Group, string | null] => {
    const asked = maybe(b, 'group', () => read.text(b, 'group', 'The group', 40)), names = views.groupNames(db), same = (x: string) => x.toLowerCase() === asked?.toLowerCase()
    const kinds = Object.keys(GROUPS) as Group[], kind = kinds.find((k) => same(names[k])) ?? kinds.find((k) => same(k) || same(GROUPS[k]))
    if (!asked || kind) return [kind ?? guessGroup(name, null, null), null]
    return [before ?? guessGroup(`${name} ${asked}`, null, null), views.groups(db).find(same) ?? asked]
  }
  app.put('/api/groups', async (c) => {
    const b = await readBody(c), from = read.text(b, 'from', 'The group'), to = read.text(b, 'to', 'A name', 40), names = views.groupNames(db)
    const all = new Set([...Object.values(names), ...views.groups(db)])
    if (!all.has(from)) throw bad('That group is no longer there. Reload the page.')
    if ([...all].some((n) => n !== from && n.toLowerCase() === to.toLowerCase())) throw bad('There is already a group with that name.')
    atomically(db, () => {
      for (const [kind, name] of Object.entries(names)) if (name === from) db.prepare('INSERT INTO group_names (kind, name) VALUES (?, ?) ON CONFLICT(kind) DO UPDATE SET name = excluded.name').run(kind, to)
      for (const table of ['planned', 'repeating']) db.prepare(`UPDATE ${table} SET label = ? WHERE label = ?`).run(to, from)
    })
    return c.json({ ok: true })
  })
  app.put('/api/repeating', async (c) => {
    const b = await readBody(c), merchant = read.text(b, 'merchant', 'The charge'), found = views.apps(db).find((a) => a.merchant === merchant)
    db.prepare('INSERT INTO repeating (merchant, kind, label) VALUES (?, ?, ?) ON CONFLICT(merchant) DO UPDATE SET kind = excluded.kind, label = excluded.label')
      .run(merchant, ...groupOf(b, merchant, found?.group))
    return c.json({ ok: true })
  })
  app.get('/api/month/:month', (c) => {
    if (!isDate(`${c.req.param('month')}-01`)) throw bad('Use a month such as 2026-12.')
    return c.json(views.month(db, c.req.param('month')))
  })
  app.get('/api/year/:year', (c) => {
    if (!/^\d{4}$/.test(c.req.param('year'))) throw bad('Use a year such as 2026.')
    const first = Number(c.req.query('first') ?? 1)
    if (!Number.isInteger(first) || first < 1 || first > 12) throw bad('Use a first month from 1 to 12.')
    return c.json(views.year(db, c.req.param('year'), first))
  })

  app.get('/api/patterns', (c) => c.json(patterns(db)))
  app.post('/api/patterns/pick', async (c) => {
    const b = await readBody(c)
    pickCut(db, read.text(b, 'key', 'The saving', 300), b.picked === true)
    return c.json({ ok: true })
  })

  app.get('/api/transactions', (c) => {
    const q = c.req.query()
    return c.json(views.transactions(db, {
      month: /^\d{4}(-\d\d)?$/.test(q.month ?? '') ? q.month : undefined,
      account: Number(q.account) || undefined, category: q.category === 'none' ? 'none' : Number(q.category) || undefined,
      q: q.q?.slice(0, 100), offset: Math.max(0, Number(q.offset) || 0),
    }))
  })
  app.post('/api/transactions', async (c) => {
    const b = await readBody(c)
    const description = read.text(b, 'description', 'What it was for')
    const amount = read.money(b, 'amount', 'The entry')
    if (!amount) throw bad('The amount cannot be zero.')
    db.prepare(`INSERT INTO transactions (account_id, date, description, merchant, amount, category_id, note, fingerprint) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(read.id(b, 'accountId', 'an account'), read.date(b, 'date', 'The entry'), description, merchantOf(description), amount,
        maybe(b, 'categoryId', () => read.id(b, 'categoryId', 'a category')), maybe(b, 'note', () => read.text(b, 'note', 'A note', 500)), `manual:${randomUUID()}`)
    return c.json({ ok: true })
  })
  app.patch('/api/transactions/:id', async (c) => {
    const b = await readBody(c)
    const id = idOf(c)
    const row = db.prepare('SELECT merchant, fingerprint FROM transactions WHERE id = ?').get(id)
    if (!row) throw new HTTPException(404, { message: 'That entry is no longer there. Reload the page.' })
    if ('amount' in b) {
      // A bank's own line stays as the bank wrote it. Only entries typed by hand can be corrected.
      if (!String(row.fingerprint).startsWith('manual:')) throw bad('This entry came from a statement, so its amount and date stay as they are.')
      const amount = read.money(b, 'amount', 'The entry')
      if (!amount) throw bad('The amount cannot be zero.')
      const description = read.text(b, 'description', 'What it was for')
      row.merchant = merchantOf(description)
      run('UPDATE transactions SET amount = ?, date = ?, description = ?, merchant = ?, account_id = ? WHERE id = ?', amount, read.date(b, 'date', 'The entry'),
        description, row.merchant, read.id(b, 'accountId', 'an account'), id)
    }
    if ('note' in b) run('UPDATE transactions SET note = ? WHERE id = ?', maybe(b, 'note', () => read.text(b, 'note', 'A note', 500)), id)
    if (!('categoryId' in b)) return c.json({ others: 0 })
    const category = maybe(b, 'categoryId', () => read.id(b, 'categoryId', 'a category'))
    const merchant = String(row.merchant)
    if (b.everywhere === true && category !== null) {
      atomically(db, () => {
        db.prepare('INSERT INTO rules (merchant, category_id) VALUES (?, ?) ON CONFLICT(merchant) DO UPDATE SET category_id = excluded.category_id').run(merchant, category)
        db.prepare('UPDATE transactions SET category_id = ? WHERE merchant = ?').run(category, merchant)
      })
      return c.json({ others: 0 })
    }
    run('UPDATE transactions SET category_id = ? WHERE id = ?', category, id)
    const others = db.prepare('SELECT count(*) AS n FROM transactions WHERE merchant = ? AND id != ? AND category_id IS NOT ?').get(merchant, id, category)
    return c.json({ others: Number(others!.n), merchant })
  })
  app.delete('/api/transactions/:id', (c) => { run('DELETE FROM transactions WHERE id = ?', idOf(c)); return c.json({ ok: true }) })

  const accountFields = (b: Body) => {
    const last4 = maybe(b, 'last4', () => read.text(b, 'last4', 'The last four digits', 4))
    if (last4 && !/^\d{4}$/.test(last4)) throw bad('Enter only the last four digits. Never store a full card number here.')
    return [read.text(b, 'name', 'A name', 60), read.oneOf(b, 'kind', ['bank', 'card', 'cash'], 'The type'), last4,
      maybe(b, 'creditLimit', () => read.positive(b, 'creditLimit', 'The credit limit')),
      maybe(b, 'openingBalance', () => read.money(b, 'openingBalance', 'The opening balance')), b.closed === true ? 1 : 0] as const
  }
  app.post('/api/accounts', async (c) => {
    db.prepare('INSERT INTO accounts (name, kind, last4, credit_limit, opening_balance, closed) VALUES (?, ?, ?, ?, ?, ?)').run(...accountFields(await readBody(c)))
    return c.json({ ok: true })
  })
  app.put('/api/accounts/:id', async (c) => {
    run('UPDATE accounts SET name = ?, kind = ?, last4 = ?, credit_limit = ?, opening_balance = ?, closed = ? WHERE id = ?', ...accountFields(await readBody(c)), idOf(c))
    return c.json({ ok: true })
  })
  app.delete('/api/accounts/:id', (c) => { run('DELETE FROM accounts WHERE id = ?', idOf(c)); return c.json({ ok: true }) })

  const cardOf = (id: number) => {
    if (!db.prepare("SELECT 1 FROM accounts WHERE id = ? AND kind = 'card'").get(id)) throw new HTTPException(404, { message: 'That card is no longer here. Reload the page.' })
    return id
  }
  app.put('/api/accounts/:id/terms', async (c) => {
    const b = await readBody(c)
    const back = maybe(b, 'back', () => Number(b.back))
    if (back !== null && !(back >= 0 && back <= 100)) throw bad('What you get back must be between 0 and 100 percent.')
    db.prepare('INSERT OR REPLACE INTO card_terms (account_id, fee, fee_on, waiver, back) VALUES (?, ?, ?, ?, ?)').run(cardOf(idOf(c)),
      maybe(b, 'fee', () => read.positive(b, 'fee', 'The yearly fee')) ?? 0, maybe(b, 'feeOn', () => read.date(b, 'feeOn', 'The fee')),
      maybe(b, 'waiver', () => read.positive(b, 'waiver', 'The spending that skips the fee')), back)
    return c.json({ ok: true })
  })
  app.post('/api/accounts/:id/points', async (c) => {
    const b = await readBody(c)
    db.prepare('INSERT INTO card_points (account_id, side, text, per_year) VALUES (?, ?, ?, ?)').run(cardOf(idOf(c)), read.oneOf(b, 'side', ['good', 'bad'], 'The kind'),
      read.text(b, 'text', 'The point', 120), maybe(b, 'perYear', () => read.positive(b, 'perYear', 'Times a year')))
    return c.json({ ok: true })
  })
  app.delete('/api/card_points/:id', (c) => { run('DELETE FROM card_points WHERE id = ?', idOf(c)); return c.json({ ok: true }) })
  app.post('/api/card_points/:id/uses', (c) => { db.prepare('INSERT INTO card_uses (point_id, date) VALUES (?, ?)').run(idOf(c), today()); return c.json({ ok: true }) })
  app.delete('/api/card_points/:id/uses', (c) => { run('DELETE FROM card_uses WHERE id = (SELECT max(id) FROM card_uses WHERE point_id = ?)', idOf(c)); return c.json({ ok: true }) })

  const categoryFields = (b: Body) => [read.text(b, 'name', 'A name', 60), read.oneOf(b, 'kind', ['income', 'spend', 'loan', 'invest', 'moved'], 'How it counts'),
    maybe(b, 'monthlyLimit', () => read.positive(b, 'monthlyLimit', 'The limit')), b.early === true ? 1 : null, maybe(b, 'icon', () => read.oneOf(b, 'icon', [...ICONS], 'The icon'))] as const
  app.post('/api/categories', async (c) => {
    db.prepare('INSERT INTO categories (name, kind, monthly_limit, early, icon) VALUES (?, ?, ?, ?, ?)').run(...categoryFields(await readBody(c)))
    return c.json({ ok: true })
  })
  app.put('/api/categories/:id', async (c) => {
    run('UPDATE categories SET name = ?, kind = ?, monthly_limit = ?, early = ?, icon = ? WHERE id = ?', ...categoryFields(await readBody(c)), idOf(c))
    return c.json({ ok: true })
  })
  app.post('/api/categories/:id/merge', async (c) => {
    const into = read.id(await readBody(c), 'into', 'a category')
    if (into === idOf(c)) throw bad('Choose a different category.')
    atomically(db, () => {
      db.prepare('UPDATE transactions SET category_id = ? WHERE category_id = ?').run(into, idOf(c))
      db.prepare('UPDATE rules SET category_id = ? WHERE category_id = ?').run(into, idOf(c))
      run('DELETE FROM categories WHERE id = ?', idOf(c))
    })
    return c.json({ ok: true })
  })
  app.delete('/api/categories/:id', (c) => { run('DELETE FROM categories WHERE id = ?', idOf(c)); return c.json({ ok: true }) })

  app.get('/api/accounts/:id/billed', (c) => c.json(views.billed(db, idOf(c), Number(c.req.query('bill')) || null)))
  app.post('/api/bills', async (c) => {
    const b = await readBody(c)
    db.prepare('INSERT INTO bills (account_id, statement_date, due_date, total, minimum) VALUES (?, ?, ?, ?, ?)').run(
      read.id(b, 'accountId', 'a card'), maybe(b, 'statementDate', () => read.date(b, 'statementDate', 'The statement')),
      read.date(b, 'dueDate', 'The bill'), read.positive(b, 'total', 'The bill'), maybe(b, 'minimum', () => read.positive(b, 'minimum', 'The minimum due')))
    return c.json({ ok: true })
  })
  app.patch('/api/bills/:id', async (c) => {
    const b = await readBody(c)
    run('UPDATE bills SET paid_on = ? WHERE id = ?', b.paid === true ? today() : null, idOf(c))
    return c.json({ ok: true })
  })
  app.delete('/api/bills/:id', (c) => { run('DELETE FROM bills WHERE id = ?', idOf(c)); return c.json({ ok: true }) })

  const loanFields = (b: Body) => {
    const principal = read.positive(b, 'principal', 'The loan')
    const rate = maybe(b, 'rate', () => Number(b.rate)) ?? 0
    if (!(rate >= 0 && rate <= 100)) throw bad('The interest must be between 0 and 100 percent a year.')
    const months = maybe(b, 'months', () => read.positive(b, 'months', 'The number of months'))
    if (months && months > 600) throw bad('The number of months can be up to 600.')
    const emi = maybe(b, 'emi', () => read.positive(b, 'emi', 'The EMI')) ?? (months ? emiFor(principal, rate, months) : null)
    if (rate > 0 && !emi) throw bad('Enter the EMI or the number of months.')
    const closeFee = maybe(b, 'closeFee', () => Number(b.closeFee))
    if (closeFee !== null && !(closeFee >= 0 && closeFee <= 100)) throw bad('The charge to close early must be between 0 and 100 percent.')
    return [read.text(b, 'name', 'A name', 60), read.oneOf(b, 'direction', ['borrowed', 'lent'], 'The direction'), principal, rate, emi,
      read.date(b, 'firstDue', 'The loan'), maybe(b, 'accountId', () => read.id(b, 'accountId', 'an account')),
      maybe(b, 'why', () => read.text(b, 'why', 'What it was for', 200)), maybe(b, 'rateType', () => read.oneOf(b, 'rateType', ['fixed', 'floating'], 'The kind of interest')), closeFee,
      maybe(b, 'closeAfter', () => read.positive(b, 'closeAfter', 'The number of EMIs')), maybe(b, 'terms', () => read.text(b, 'terms', 'What was agreed', 1000))] as const
  }
  const addLoan = (fields: ReturnType<typeof loanFields>) =>
    db.prepare('INSERT INTO loans (name, direction, principal, rate, emi, first_due, account_id, why, rate_type, close_fee, close_after, terms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(...fields)
  app.post('/api/loans', async (c) => { addLoan(loanFields(await readBody(c))); return c.json({ ok: true }) })
  // Without `save` this only says what is in the file.
  app.post('/api/import/loans', async (c) => {
    const b = await readBody(c)
    const lines = readLoans(typeof b.text === 'string' ? b.text : ''), find = accountFinder(db, false)
    if (!lines.length) throw bad('No loans were found. The first line needs headings such as Name, Principal, Rate, EMI and First EMI.')
    const same = db.prepare('SELECT 1 FROM loans WHERE lower(name) = lower(?) AND principal = ? AND first_due = ?')
    return c.json(atomically(db, () => lines.map(({ line, loan, account }): LoanLine => {
      const from = account === null ? null : find(account)
      const about = { line, name: String(loan.name ?? ''), account, paidFrom: from?.name ?? null }
      try {
        const fields = loanFields({ ...loan, accountId: from?.id }), [name, , principal, , emi, firstDue] = fields
        const have = same.get(name, principal, firstDue) !== undefined
        if (b.save === true && !have) addLoan(fields)
        return { ...about, principal, emi, firstDue, have, problem: null }
      } catch (error) {
        if (!(error instanceof HTTPException)) throw error
        return { ...about, principal: null, emi: null, firstDue: null, have: false, problem: error.message }
      }
    })))
  })
  app.put('/api/loans/:id', async (c) => {
    run('UPDATE loans SET name = ?, direction = ?, principal = ?, rate = ?, emi = ?, first_due = ?, account_id = ?, why = ?, rate_type = ?, close_fee = ?, close_after = ?, terms = ? WHERE id = ?', ...loanFields(await readBody(c)), idOf(c))
    return c.json({ ok: true })
  })
  app.delete('/api/loans/:id', (c) => { run('DELETE FROM loans WHERE id = ?', idOf(c)); return c.json({ ok: true }) })
  app.post('/api/loans/:id/payments', async (c) => {
    const b = await readBody(c)
    db.prepare('INSERT INTO loan_payments (loan_id, date, amount) VALUES (?, ?, ?)').run(idOf(c), read.date(b, 'date', 'The payment'), read.positive(b, 'amount', 'The payment'))
    return c.json({ ok: true })
  })
  app.delete('/api/loan_payments/:id', (c) => { run('DELETE FROM loan_payments WHERE id = ?', idOf(c)); return c.json({ ok: true }) })

  const policyFields = (b: Body) => {
    const every = read.oneOf(b, 'every', ['month', 'quarter', 'half', 'year', 'once'], 'How often it is paid')
    const note = (key: string, label: string, max = 100) => maybe(b, key, () => read.text(b, key, label, max))
    return [read.oneOf(b, 'kind', ['vehicle', 'health', 'life', 'other'], 'The type'), read.text(b, 'name', 'A name', 60), note('covers', 'Who or what it covers'),
      note('insurer', 'The insurer'), note('number', 'The policy number', 60), note('helpline', 'The claim number', 60), note('note', 'The note', 500),
      maybe(b, 'cover', () => read.positive(b, 'cover', 'The cover')), read.positive(b, 'premium', 'The premium'), every,
      maybe(b, 'dueOn', () => read.date(b, 'dueOn', 'The next premium')), maybe(b, 'endsOn', () => read.date(b, 'endsOn', 'The end of the cover')),
      maybe(b, 'accountId', () => read.id(b, 'accountId', 'an account')),
      maybe(b, 'whose', () => read.oneOf(b, 'whose', ['mine', 'family', 'both'], 'Who it is for')), note('nominee', 'The nominee')] as const
  }
  app.post('/api/policies', async (c) => {
    db.prepare(`INSERT INTO policies (kind, name, covers, insurer, number, helpline, note, cover, premium, every, due_on, ends_on, account_id, whose, nominee)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(...policyFields(await readBody(c)))
    return c.json({ ok: true })
  })
  app.put('/api/policies/:id', async (c) => {
    run(`UPDATE policies SET kind = ?, name = ?, covers = ?, insurer = ?, number = ?, helpline = ?, note = ?, cover = ?, premium = ?, every = ?,
      due_on = ?, ends_on = ?, account_id = ?, whose = ?, nominee = ? WHERE id = ?`, ...policyFields(await readBody(c)), idOf(c))
    return c.json({ ok: true })
  })
  // Paying moves the due date on by one premium. `dueOn` says which one was paid, so a second click changes nothing.
  app.post('/api/policies/:id/paid', async (c) => {
    const b = await readBody(c), due = read.date(b, 'dueOn', 'The premium')
    const row = db.prepare('SELECT every FROM policies WHERE id = ? AND due_on = ?').get(idOf(c), due)
    if (!row) throw bad('That premium is already marked as paid. Reload the page.')
    const months = MONTHS[row.every as PolicyEvery], next = months ? addMonthsToDate(due, months) : null
    run('UPDATE policies SET due_on = ? WHERE id = ?', next, idOf(c))
    return c.json({ ok: true })
  })
  app.delete('/api/policies/:id', (c) => { run('DELETE FROM policies WHERE id = ?', idOf(c)); return c.json({ ok: true }) })

  const plannedFields = (b: Body, before?: Group) => [read.text(b, 'name', 'A name', 60), ...groupOf(b, read.text(b, 'name', 'A name', 60), before), read.positive(b, 'amount', 'The amount'),
    read.oneOf(b, 'every', Object.keys(MONTHS), 'How often it is paid'), maybe(b, 'dueOn', () => read.date(b, 'dueOn', 'The next payment')), maybe(b, 'endsOn', () => read.date(b, 'endsOn', 'The last day')),
    maybe(b, 'accountId', () => read.id(b, 'accountId', 'an account')), maybe(b, 'note', () => read.text(b, 'note', 'The note', 500))] as const
  app.post('/api/planned', async (c) => {
    db.prepare('INSERT INTO planned (name, kind, label, amount, every, due_on, ends_on, account_id, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(...plannedFields(await readBody(c)))
    return c.json({ ok: true })
  })
  app.put('/api/planned/:id', async (c) => {
    run('UPDATE planned SET name = ?, kind = ?, label = ?, amount = ?, every = ?, due_on = ?, ends_on = ?, account_id = ?, note = ? WHERE id = ?', ...plannedFields(await readBody(c), views.planned(db).find((p) => p.id === idOf(c))?.group), idOf(c))
    return c.json({ ok: true })
  })
  // `dueOn` says which payment was made, so a second click changes nothing.
  app.post('/api/planned/:id/paid', async (c) => {
    const b = await readBody(c), due = read.date(b, 'dueOn', 'The payment'), plan = views.planned(db).find((p) => p.id === idOf(c))
    if (plan?.dueOn !== due) throw bad('That payment is already marked as paid. Reload the page.')
    run('UPDATE planned SET due_on = ? WHERE id = ?', MONTHS[plan.every] ? addMonthsToDate(due, MONTHS[plan.every]) : null, plan.id)
    return c.json({ ok: true })
  })
  app.delete('/api/planned/:id', (c) => { run('DELETE FROM planned WHERE id = ?', idOf(c)); return c.json({ ok: true }) })
  // Rent or a SIP that was added as insurance, because there was no other place for it.
  app.post('/api/policies/:id/move', async (c) => {
    const b = await readBody(c), group = groupOf(b, String(db.prepare('SELECT name FROM policies WHERE id = ?').get(idOf(c))?.name ?? ''))
    atomically(db, () => {
      db.prepare('INSERT INTO planned (name, kind, label, amount, every, due_on, ends_on, account_id, note) SELECT name, ?, ?, premium, every, due_on, ends_on, account_id, note FROM policies WHERE id = ?').run(...group, idOf(c))
      run('DELETE FROM policies WHERE id = ?', idOf(c))
    })
    return c.json({ ok: true })
  })

  app.post('/api/import/preview', async (c) => {
    const b = await readBody(c)
    if (typeof b.text !== 'string') throw bad('Choose a CSV file.')
    const p = readStatement(b.text, b.mapping as Mapping | undefined)
    return c.json({ ...p, rows: p.rows.slice(0, 8), skipped: p.skipped.slice(0, 50), ...aboutFile(db, p) })
  })
  app.post('/api/import', async (c) => {
    const b = await readBody(c)
    if (typeof b.text !== 'string') throw bad('Choose a CSV file.')
    const p = readStatement(b.text, b.mapping as Mapping | undefined)
    if (!p.total) throw bad('No rows could be read. Check which column is which.')
    const account = maybe(b, 'accountId', () => read.id(b, 'accountId', 'an account'))
    if (account === null && p.rows.some((r) => !r.account)) throw bad('Choose the account these rows belong to.')
    const file = typeof b.file === 'string' && b.file.trim() ? b.file.trim().slice(0, 200) : 'Statement'
    return c.json({ ...saveRows(db, p.rows, account, file, p.cards), skipped: p.skipped.length })
  })
  app.delete('/api/imports/:id', (c) => { run('DELETE FROM imports WHERE id = ?', idOf(c)); return c.json({ ok: true }) })

  app.get('/api/inbox', (c) => c.json(inbox(db)))
  app.post('/api/inbox', async (c) => {
    const b = await readBody(c)
    const text = read.text(b, 'text', 'The text of the mail', 20_000)
    const { found } = takeMails(db, messagesIn(text, today()).map((t) => ({ id: `pasted:${createHash('sha256').update(t).digest('hex')}`, from: 'Pasted by you', subject: 'Pasted mail', date: today(), text: t, pasted: true })))
    if (!found) throw bad('No new payment or bill was found in that text.')
    return c.json({ found })
  })
  app.post('/api/gmail/connect', async (c) => {
    if (demo || !c.req.header('host')) throw bad('The demo reads made up mails only. Gmail can be connected in your own copy of Bahi.')
    const b = await readBody(c)
    return c.json({ url: startConnect(db, c.req.header('host')!, Number(read.oneOf(b, 'days', ['30', '90', '365'], 'How far back to read'))) })
  })
  app.post('/api/gmail/read', async (c) => c.json(await readGmail(db, read.text(await readBody(c), 'email', 'The mailbox', 320))))
  app.put('/api/gmail/auto', async (c) => { setAuto(db, (await readBody(c)).auto === true); return c.json({ ok: true }) })
  app.get('/api/inbox/:id/pdf', async (c) => {
    const row = db.prepare("SELECT mail_id FROM inbox WHERE id = ? AND mail_id LIKE 'gmail:%'").get(idOf(c))
    if (!row) throw bad('That mail did not come from Gmail.')
    return c.json(await attachedPdf(db, String(row.mail_id)))
  })
  app.delete('/api/gmail', async (c) => c.json(await disconnect(db, read.text(await readBody(c), 'email', 'The mailbox', 320))))
  app.post('/api/inbox/add', async (c) => {
    const b = await readBody(c)
    if (!Array.isArray(b.items) || b.items.length > 5000) throw bad('Choose what to add.')
    return c.json(addFromInbox(db, b.items.map((i: Body) => ({ id: read.id(i ?? {}, 'id', 'a mail'), categoryId: maybe(i, 'categoryId', () => read.id(i, 'categoryId', 'a category')), again: i.again === true }))))
  })
  app.post('/api/inbox/skip', async (c) => {
    const b = await readBody(c)
    if (!Array.isArray(b.ids)) throw bad('Choose what to skip.')
    const skip = db.prepare("UPDATE inbox SET state = 'skipped' WHERE id = ? AND state = 'new'")
    for (const id of b.ids) skip.run(read.id({ id }, 'id', 'a mail'))
    return c.json({ ok: true })
  })
  // Puts mails back on the list. An entry that one of them matched or wrote stays in the book.
  app.post('/api/inbox/back', async (c) => {
    const b = await readBody(c)
    if (!Array.isArray(b.ids) || b.ids.length > 5000) throw bad('Choose what to put back.')
    const ids = b.ids.map((id: unknown) => read.id({ id }, 'id', 'a mail'))
    const back = db.prepare("UPDATE inbox SET state = 'new', transaction_id = NULL WHERE id = ? AND state IN ('skipped', 'added')")
    atomically(db, () => { for (const id of ids) back.run(id) })
    return c.json({ ok: true })
  })
  app.post('/api/inbox/account', async (c) => {
    const b = await readBody(c)
    const last4 = read.text(b, 'last4', 'The last four digits', 4), account = read.id(b, 'accountId', 'an account')
    if (!/^\d{3,4}$/.test(last4)) throw bad('Enter only the last four digits.')
    chooseAccount(db, last4, account)
    return c.json({ ok: true })
  })

  app.get('/api/export', (c) => {
    c.header('Content-Disposition', `attachment; filename="bahi-${id}-${today()}.json"`)
    return c.json({ app: 'bahi', version: VERSION, exportedOn: today(), ...Object.fromEntries(TABLES.map((t) => [t, db.prepare(`SELECT * FROM ${t}`).all()])) })
  })
  app.post('/api/restore', async (c) => {
    const b = await readBody(c)
    const version = Number(b.version)
    const older = (t: typeof TABLES[number]) => b[t] === undefined && version < (ADDED_IN[t] ?? 0)
    if (b.app !== 'bahi' || !Number.isInteger(b.version) || version < 1 || version > VERSION || TABLES.some((t) => !Array.isArray(b[t]) && !older(t))) throw bad('That is not a backup this version of the app can read.')
    try {
      atomically(db, () => {
        for (const t of TABLES) db.exec(`DELETE FROM ${t}`)
        // Parents go in before the rows that point at them, the reverse of the order used to delete.
        for (const t of [...TABLES].reverse()) {
          const columns = db.prepare(`PRAGMA table_info(${t})`).all().map((x) => String(x.name))
          const add = db.prepare(`INSERT INTO ${t} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
          for (const r of (b[t] ?? []) as Row[]) add.run(...columns.map((k) => (r[k] ?? null) as SQLInputValue))
        }
      })
    } catch (error) {
      console.error(error)
      throw bad('That backup is damaged, so nothing was changed.')
    }
    return c.json({ ok: true })
  })
  app.post('/api/delete_everything', async (c) => {
    if ((await readBody(c)).confirm !== 'delete') throw bad('Type delete to confirm.')
    await disconnectAll(db)
    atomically(db, () => { for (const t of TABLES) db.exec(`DELETE FROM ${t}`) })
    db.exec('VACUUM')
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    addStarterCategories(db, readSetting(db, 'template'))
    return c.json({ ok: true })
  })
  app.all('/api/*', () => { throw new HTTPException(404, { message: 'Not found.' }) })
  return app
}
