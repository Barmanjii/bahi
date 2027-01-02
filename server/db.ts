import { chmodSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { TEMPLATES } from '../shared/look.ts'
import type { Template } from '../shared/look.ts'
import type { CategoryKind } from '../shared/types.ts'

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  kind TEXT NOT NULL CHECK (kind IN ('bank','card','cash')),
  last4 TEXT CHECK (last4 IS NULL OR length(last4) = 4),
  credit_limit INTEGER, opening_balance INTEGER, closed INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  kind TEXT NOT NULL CHECK (kind IN ('income','spend','loan','invest','moved')), monthly_limit INTEGER, early INTEGER, icon TEXT);
CREATE TABLE IF NOT EXISTS imports (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, added_on TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  date TEXT NOT NULL, description TEXT NOT NULL, merchant TEXT NOT NULL, amount INTEGER NOT NULL,
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL, note TEXT,
  fingerprint TEXT NOT NULL UNIQUE,
  import_id INTEGER REFERENCES imports(id) ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS transactions_date ON transactions(date);
CREATE INDEX IF NOT EXISTS transactions_merchant ON transactions(merchant);
CREATE INDEX IF NOT EXISTS transactions_account ON transactions(account_id, date, amount);
CREATE TABLE IF NOT EXISTS rules (merchant TEXT PRIMARY KEY, category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS bills (
  id INTEGER PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  statement_date TEXT, due_date TEXT NOT NULL, total INTEGER NOT NULL, minimum INTEGER, paid_on TEXT);
CREATE TABLE IF NOT EXISTS loans (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, direction TEXT NOT NULL CHECK (direction IN ('borrowed','lent')),
  principal INTEGER NOT NULL, rate REAL NOT NULL DEFAULT 0, emi INTEGER, first_due TEXT NOT NULL,
  account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  why TEXT, rate_type TEXT, close_fee REAL, close_after INTEGER, terms TEXT);
CREATE TABLE IF NOT EXISTS loan_payments (
  id INTEGER PRIMARY KEY, loan_id INTEGER NOT NULL REFERENCES loans(id) ON DELETE CASCADE,
  date TEXT NOT NULL, amount INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS card_terms (
  account_id INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  fee INTEGER NOT NULL DEFAULT 0, fee_on TEXT, waiver INTEGER, back REAL);
CREATE TABLE IF NOT EXISTS card_points (
  id INTEGER PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  side TEXT NOT NULL CHECK (side IN ('good','bad')), text TEXT NOT NULL, per_year INTEGER);
CREATE TABLE IF NOT EXISTS card_uses (
  id INTEGER PRIMARY KEY, point_id INTEGER NOT NULL REFERENCES card_points(id) ON DELETE CASCADE, date TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS repeating (merchant TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('subscription','bill','sip')), label TEXT);
CREATE TABLE IF NOT EXISTS group_names (kind TEXT PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS policies (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('vehicle','health','life','other')),
  name TEXT NOT NULL, covers TEXT, insurer TEXT, number TEXT, helpline TEXT, note TEXT, cover INTEGER,
  premium INTEGER NOT NULL, every TEXT NOT NULL CHECK (every IN ('month','quarter','half','year','once')),
  due_on TEXT, ends_on TEXT, account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  whose TEXT, nominee TEXT);
CREATE TABLE IF NOT EXISTS planned (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('subscription','bill','sip')), amount INTEGER NOT NULL,
  every TEXT NOT NULL CHECK (every IN ('month','quarter','half','year','once')), due_on TEXT, ends_on TEXT,
  account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL, note TEXT, label TEXT);
CREATE TABLE IF NOT EXISTS inbox (
  id INTEGER PRIMARY KEY, mail_id TEXT NOT NULL UNIQUE, kind TEXT NOT NULL CHECK (kind IN ('entry','bill','unread')),
  state TEXT NOT NULL CHECK (state IN ('new','added','skipped')), sender TEXT NOT NULL, subject TEXT NOT NULL, received_on TEXT NOT NULL,
  last4 TEXT, account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL, date TEXT, description TEXT, amount INTEGER, minimum INTEGER, due_on TEXT,
  transaction_id INTEGER REFERENCES transactions(id) ON DELETE SET NULL, proven INTEGER, ref TEXT, box TEXT);
`

/** Every table that a backup holds, with the ones that point at others first. */
export const TABLES = ['inbox', 'group_names', 'planned', 'repeating', 'policies', 'card_uses', 'card_points', 'card_terms', 'loan_payments', 'loans', 'bills', 'rules', 'transactions', 'imports', 'categories', 'accounts'] as const

/** Every template needs these, or card bills, transfers and what is paid off in instalments would be counted as spending. */
const ALWAYS: Record<string, CategoryKind> = { 'Card bills': 'moved', 'Own transfers': 'moved', 'Bought on EMI': 'moved' }
const kinds = (kind: CategoryKind, ...names: string[]) => Object.fromEntries(names.map((n) => [n, kind]))

const STARTERS: Record<Template, Record<string, CategoryKind>> = {
  personal: {
    ...kinds('income', 'Salary', 'Interest and refunds'),
    ...kinds('spend', 'Rent', 'Groceries', 'Eating out', 'Fuel and travel', 'Phone and utilities', 'Subscriptions', 'Shopping', 'Health', 'Insurance', 'Family', 'Bank fees', 'Other'),
    ...kinds('loan', 'Loan repayments'), ...kinds('invest', 'Investments'), ...kinds('moved', 'Friends'),
  },
  household: {
    ...kinds('income', 'Contributions', 'Interest and refunds'),
    ...kinds('spend', 'Rent', 'Groceries', 'Milk and vegetables', 'Electricity and water', 'Gas', 'Phone and internet', 'House help', 'School', 'Repairs', 'Health', 'Festivals and gifts', 'Other'),
    ...kinds('loan', 'Loan repayments'), ...kinds('invest', 'Savings'),
  },
  student: {
    ...kinds('income', 'Pocket money', 'Scholarship', 'Part time work'),
    ...kinds('spend', 'Fees', 'Books and supplies', 'Hostel and rent', 'Food', 'Travel', 'Phone', 'Outings', 'Subscriptions', 'Other'),
    ...kinds('loan', 'Education loan'), ...kinds('moved', 'Friends'),
  },
  business: {
    ...kinds('income', 'Sales', 'Other income'),
    ...kinds('spend', 'Stock and materials', 'Wages', 'Shop rent', 'Electricity', 'Delivery and travel', 'Packaging', 'Repairs', 'Tax', 'Bank and payment fees', 'Other'),
    ...kinds('loan', 'Loan repayments'), ...kinds('moved', 'Taken out by owner', 'Put in by owner'),
  },
  blank: {},
}

/** Raise this, and add a step that upgrades older files, whenever SCHEMA changes. */
export const VERSION = 14

/** Tables that older backups do not have, with the version that brought them. */
export const ADDED_IN: Partial<Record<typeof TABLES[number], number>> = { card_uses: 2, card_points: 2, card_terms: 2, policies: 3, repeating: 4, inbox: 7, planned: 9, group_names: 11 }

/** Columns that older files do not have yet. None can be NOT NULL, because older backups leave them out. */
const NEW_COLUMNS: Partial<Record<typeof TABLES[number], string[]>> = {
  categories: ['early INTEGER', 'icon TEXT'],
  loans: ['why TEXT', 'rate_type TEXT', 'close_fee REAL', 'close_after INTEGER', 'terms TEXT'],
  policies: ['whose TEXT', 'nominee TEXT'],
  inbox: ['proven INTEGER', 'ref TEXT', 'box TEXT'],
  planned: ['label TEXT'],
  repeating: ['label TEXT'],
}

/** Lets only the person who runs Bahi read a file. Windows goes by the folder the file is in, and some disks keep no such rules. */
export function keepPrivate(path: string) {
  if (path !== ':memory:') try { chmodSync(path, 0o600) } catch { /* It opens all the same. */ }
}

/** Opens a book, creating it with a template's categories when it is new. */
export function openLedger(path: string, template: Template = 'personal'): DatabaseSync {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(path)
  keepPrivate(path)
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON;')
  const found = Number(db.prepare('PRAGMA user_version').get()!.user_version)
  if (found > VERSION) throw new Error('This ledger was made by a newer version of the app. Update the app to open it.')
  db.exec(SCHEMA)
  if (found && found < VERSION) {
    for (const [table, columns] of Object.entries(NEW_COLUMNS)) {
      const have = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => String(c.name))
      for (const column of columns) if (!have.includes(column.split(' ')[0])) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column}`)
    }
    // Before version 14 a book had one mailbox at most, so every mail came from that one.
    if (found < 14) db.prepare("UPDATE inbox SET box = (SELECT json_extract(value, '$.email') FROM settings WHERE key = 'gmail') WHERE mail_id LIKE 'gmail:%'").run()
  }
  db.exec(`PRAGMA user_version = ${VERSION}`)
  if (!readSetting(db, 'template')) {
    writeSetting(db, 'template', template)
    // A book made before templates existed already has its categories.
    if (!db.prepare('SELECT 1 FROM categories').get()) addStarterCategories(db, template)
  }
  return db
}

export function readSetting(db: DatabaseSync, key: string): string | null {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key)
  return row ? String(row.value) : null
}

export function writeSetting(db: DatabaseSync, key: string, value: string) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)
}

/** Adds a template's categories to a book that has none. */
export function addStarterCategories(db: DatabaseSync, template: string | null) {
  const add = db.prepare('INSERT INTO categories (name, kind) VALUES (?, ?)')
  const starter = STARTERS[template && Object.hasOwn(TEMPLATES, template) ? template as Template : 'personal']
  for (const row of Object.entries({ ...starter, ...ALWAYS })) add.run(...row)
}

/** Runs work in one transaction, undoing all of it if any part fails. */
export function atomically<T>(db: DatabaseSync, work: () => T): T {
  db.exec('BEGIN')
  try {
    const result = work()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
