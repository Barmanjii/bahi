import { randomUUID } from 'node:crypto'
import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { HTTPException } from 'hono/http-exception'
import { isDate, today } from '../shared/dates.ts'
import { emiFor } from '../shared/loan.ts'
import { merchantOf } from '../shared/merchant.ts'
import type { Mapping } from '../shared/types.ts'
import { addStarterCategories, atomically, TABLES, VERSION } from './db.ts'
import { readStatement, saveRows } from './importer.ts'
import * as views from './views.ts'

const LOCAL = new Set(['127.0.0.1', 'localhost', '[::1]'])
type Body = Record<string, unknown>
type Row = Record<string, unknown>

const bad = (message: string) => new HTTPException(400, { message })

/** Reads fields from a request body, refusing anything of the wrong shape. */
const read = {
  text(b: Body, key: string, label: string, max = 200): string {
    const v = typeof b[key] === 'string' ? b[key].trim() : ''
    if (!v || v.length > max) throw bad(`${label} is needed, up to ${max} characters.`)
    return v
  },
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

/** Builds the API around one open ledger. */
export function buildApp(db: DatabaseSync, demo: boolean): Hono {
  const app = new Hono()
  const run = (sql: string, ...v: SQLInputValue[]) => {
    const { changes } = db.prepare(sql).run(...v)
    if (!changes) throw new HTTPException(404, { message: 'That entry is no longer there. Reload the page.' })
  }

  // Another website open in the same browser must not be able to read or change the ledger.
  app.use(async (c, next) => {
    const host = (c.req.header('host') ?? '').replace(/:\d+$/, '')
    if (!LOCAL.has(host)) throw new HTTPException(403, { message: 'Open this app from its own computer.' })
    const origin = c.req.header('origin')
    if (origin && !LOCAL.has(new URL(origin === 'null' ? 'http://null' : origin).hostname)) throw new HTTPException(403, { message: 'Blocked: request came from another site.' })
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
  const body = async (c: { req: { json(): Promise<unknown> } }): Promise<Body> => {
    const b = await c.req.json().catch(() => null)
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw bad('Send JSON.')
    return b as Body
  }
  const idOf = (c: { req: { param(k: string): string | undefined } }) => Number(c.req.param('id'))

  app.get('/api/setup', (c) => c.json(views.setup(db, demo)))
  app.get('/api/apps', (c) => c.json(views.apps(db)))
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

  app.get('/api/transactions', (c) => {
    const q = c.req.query()
    return c.json(views.transactions(db, {
      month: /^\d{4}(-\d\d)?$/.test(q.month ?? '') ? q.month : undefined,
      account: Number(q.account) || undefined, category: q.category === 'none' ? 'none' : Number(q.category) || undefined,
      q: q.q?.slice(0, 100), offset: Math.max(0, Number(q.offset) || 0),
    }))
  })
  app.post('/api/transactions', async (c) => {
    const b = await body(c)
    const description = read.text(b, 'description', 'What it was for')
    const amount = read.money(b, 'amount', 'The entry')
    if (!amount) throw bad('The amount cannot be zero.')
    db.prepare(`INSERT INTO transactions (account_id, date, description, merchant, amount, category_id, note, fingerprint) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(read.id(b, 'accountId', 'an account'), read.date(b, 'date', 'The entry'), description, merchantOf(description), amount,
        maybe(b, 'categoryId', () => read.id(b, 'categoryId', 'a category')), maybe(b, 'note', () => read.text(b, 'note', 'A note', 500)), `manual:${randomUUID()}`)
    return c.json({ ok: true })
  })
  app.patch('/api/transactions/:id', async (c) => {
    const b = await body(c)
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
    db.prepare('INSERT INTO accounts (name, kind, last4, credit_limit, opening_balance, closed) VALUES (?, ?, ?, ?, ?, ?)').run(...accountFields(await body(c)))
    return c.json({ ok: true })
  })
  app.put('/api/accounts/:id', async (c) => {
    run('UPDATE accounts SET name = ?, kind = ?, last4 = ?, credit_limit = ?, opening_balance = ?, closed = ? WHERE id = ?', ...accountFields(await body(c)), idOf(c))
    return c.json({ ok: true })
  })
  app.delete('/api/accounts/:id', (c) => { run('DELETE FROM accounts WHERE id = ?', idOf(c)); return c.json({ ok: true }) })

  const categoryFields = (b: Body) => [read.text(b, 'name', 'A name', 60), read.oneOf(b, 'kind', ['income', 'spend', 'loan', 'invest', 'moved'], 'How it counts'),
    maybe(b, 'monthlyLimit', () => read.positive(b, 'monthlyLimit', 'The limit'))] as const
  app.post('/api/categories', async (c) => {
    db.prepare('INSERT INTO categories (name, kind, monthly_limit) VALUES (?, ?, ?)').run(...categoryFields(await body(c)))
    return c.json({ ok: true })
  })
  app.put('/api/categories/:id', async (c) => {
    run('UPDATE categories SET name = ?, kind = ?, monthly_limit = ? WHERE id = ?', ...categoryFields(await body(c)), idOf(c))
    return c.json({ ok: true })
  })
  app.post('/api/categories/:id/merge', async (c) => {
    const into = read.id(await body(c), 'into', 'a category')
    if (into === idOf(c)) throw bad('Choose a different category.')
    atomically(db, () => {
      db.prepare('UPDATE transactions SET category_id = ? WHERE category_id = ?').run(into, idOf(c))
      db.prepare('UPDATE rules SET category_id = ? WHERE category_id = ?').run(into, idOf(c))
      run('DELETE FROM categories WHERE id = ?', idOf(c))
    })
    return c.json({ ok: true })
  })
  app.delete('/api/categories/:id', (c) => { run('DELETE FROM categories WHERE id = ?', idOf(c)); return c.json({ ok: true }) })

  app.post('/api/bills', async (c) => {
    const b = await body(c)
    db.prepare('INSERT INTO bills (account_id, statement_date, due_date, total, minimum) VALUES (?, ?, ?, ?, ?)').run(
      read.id(b, 'accountId', 'a card'), maybe(b, 'statementDate', () => read.date(b, 'statementDate', 'The statement')),
      read.date(b, 'dueDate', 'The bill'), read.positive(b, 'total', 'The bill'), maybe(b, 'minimum', () => read.positive(b, 'minimum', 'The minimum due')))
    return c.json({ ok: true })
  })
  app.patch('/api/bills/:id', async (c) => {
    const b = await body(c)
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
    return [read.text(b, 'name', 'A name', 60), read.oneOf(b, 'direction', ['borrowed', 'lent'], 'The direction'), principal, rate, emi,
      read.date(b, 'firstDue', 'The loan'), maybe(b, 'accountId', () => read.id(b, 'accountId', 'an account'))] as const
  }
  app.post('/api/loans', async (c) => {
    db.prepare('INSERT INTO loans (name, direction, principal, rate, emi, first_due, account_id) VALUES (?, ?, ?, ?, ?, ?, ?)').run(...loanFields(await body(c)))
    return c.json({ ok: true })
  })
  app.put('/api/loans/:id', async (c) => {
    run('UPDATE loans SET name = ?, direction = ?, principal = ?, rate = ?, emi = ?, first_due = ?, account_id = ? WHERE id = ?', ...loanFields(await body(c)), idOf(c))
    return c.json({ ok: true })
  })
  app.delete('/api/loans/:id', (c) => { run('DELETE FROM loans WHERE id = ?', idOf(c)); return c.json({ ok: true }) })
  app.post('/api/loans/:id/payments', async (c) => {
    const b = await body(c)
    db.prepare('INSERT INTO loan_payments (loan_id, date, amount) VALUES (?, ?, ?)').run(idOf(c), read.date(b, 'date', 'The payment'), read.positive(b, 'amount', 'The payment'))
    return c.json({ ok: true })
  })
  app.delete('/api/loan_payments/:id', (c) => { run('DELETE FROM loan_payments WHERE id = ?', idOf(c)); return c.json({ ok: true }) })

  app.post('/api/import/preview', async (c) => {
    const b = await body(c)
    if (typeof b.text !== 'string') throw bad('Choose a CSV file.')
    const p = readStatement(b.text, b.mapping as Mapping | undefined)
    return c.json({ ...p, rows: p.rows.slice(0, 8), skipped: p.skipped.slice(0, 50), accounts: [...new Set(p.rows.map((r) => r.account).filter(Boolean))] })
  })
  app.post('/api/import', async (c) => {
    const b = await body(c)
    if (typeof b.text !== 'string') throw bad('Choose a CSV file.')
    const p = readStatement(b.text, b.mapping as Mapping | undefined)
    if (!p.total) throw bad('No rows could be read. Check which column is which.')
    const account = maybe(b, 'accountId', () => read.id(b, 'accountId', 'an account'))
    if (account === null && p.rows.some((r) => !r.account)) throw bad('Choose the account these rows belong to.')
    const file = typeof b.file === 'string' && b.file.trim() ? b.file.trim().slice(0, 200) : 'Statement'
    return c.json({ ...saveRows(db, p.rows, account, file), skipped: p.skipped.length })
  })
  app.delete('/api/imports/:id', (c) => { run('DELETE FROM imports WHERE id = ?', idOf(c)); return c.json({ ok: true }) })

  app.get('/api/export', (c) => {
    c.header('Content-Disposition', `attachment; filename="bahi-${today()}.json"`)
    return c.json({ app: 'bahi', version: VERSION, exportedOn: today(), ...Object.fromEntries(TABLES.map((t) => [t, db.prepare(`SELECT * FROM ${t}`).all()])) })
  })
  app.post('/api/restore', async (c) => {
    const b = await body(c)
    if (b.app !== 'bahi' || b.version !== VERSION || TABLES.some((t) => !Array.isArray(b[t]))) throw bad('That is not a backup made by this version of the app.')
    try {
      atomically(db, () => {
        for (const t of TABLES) db.exec(`DELETE FROM ${t}`)
        // Parents go in before the rows that point at them, the reverse of the order used to delete.
        for (const t of [...TABLES].reverse()) {
          const columns = db.prepare(`PRAGMA table_info(${t})`).all().map((x) => String(x.name))
          const add = db.prepare(`INSERT INTO ${t} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
          for (const r of b[t] as Row[]) add.run(...columns.map((k) => (r[k] ?? null) as SQLInputValue))
        }
      })
    } catch (error) {
      console.error(error)
      throw bad('That backup is damaged, so nothing was changed.')
    }
    return c.json({ ok: true })
  })
  app.post('/api/delete_everything', async (c) => {
    if ((await body(c)).confirm !== 'delete') throw bad('Type delete to confirm.')
    atomically(db, () => { for (const t of TABLES) db.exec(`DELETE FROM ${t}`) })
    db.exec('VACUUM')
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    addStarterCategories(db)
    return c.json({ ok: true })
  })
  app.all('/api/*', () => { throw new HTTPException(404, { message: 'Not found.' }) })
  return app
}
