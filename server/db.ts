import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { CategoryKind } from '../shared/types.ts'

const SCHEMA = `
CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  kind TEXT NOT NULL CHECK (kind IN ('bank','card','cash')),
  last4 TEXT CHECK (last4 IS NULL OR length(last4) = 4),
  credit_limit INTEGER, opening_balance INTEGER, closed INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  kind TEXT NOT NULL CHECK (kind IN ('income','spend','loan','invest','moved')), monthly_limit INTEGER);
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
CREATE TABLE IF NOT EXISTS rules (merchant TEXT PRIMARY KEY, category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS bills (
  id INTEGER PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  statement_date TEXT, due_date TEXT NOT NULL, total INTEGER NOT NULL, minimum INTEGER, paid_on TEXT);
CREATE TABLE IF NOT EXISTS loans (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, direction TEXT NOT NULL CHECK (direction IN ('borrowed','lent')),
  principal INTEGER NOT NULL, rate REAL NOT NULL DEFAULT 0, emi INTEGER, first_due TEXT NOT NULL,
  account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL);
CREATE TABLE IF NOT EXISTS loan_payments (
  id INTEGER PRIMARY KEY, loan_id INTEGER NOT NULL REFERENCES loans(id) ON DELETE CASCADE,
  date TEXT NOT NULL, amount INTEGER NOT NULL);
`

export const TABLES = ['loan_payments', 'loans', 'bills', 'rules', 'transactions', 'imports', 'categories', 'accounts'] as const

const STARTER: [string, CategoryKind][] = [
  ['Salary', 'income'], ['Interest and refunds', 'income'],
  ['Rent', 'spend'], ['Groceries', 'spend'], ['Eating out', 'spend'], ['Fuel and travel', 'spend'],
  ['Phone and utilities', 'spend'], ['Subscriptions', 'spend'], ['Shopping', 'spend'], ['Health', 'spend'],
  ['Insurance', 'spend'], ['Family', 'spend'], ['Bank fees', 'spend'], ['Other', 'spend'],
  ['Loan repayments', 'loan'], ['Investments', 'invest'],
  ['Card bills', 'moved'], ['Own transfers', 'moved'], ['Friends', 'moved'],
]

/** Raise this, and add a step that upgrades older files, whenever SCHEMA changes. */
export const VERSION = 1

/** Opens the ledger, creating it with starter categories when it is new. */
export function openLedger(path: string): DatabaseSync {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path)
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON;')
  const found = Number(db.prepare('PRAGMA user_version').get()!.user_version)
  if (found > VERSION) throw new Error('This ledger was made by a newer version of the app. Update the app to open it.')
  db.exec(SCHEMA)
  db.exec(`PRAGMA user_version = ${VERSION}`)
  addStarterCategories(db)
  return db
}

/** Fills in the starter categories if there are none. */
export function addStarterCategories(db: DatabaseSync) {
  if (db.prepare('SELECT count(*) n FROM categories').get()!.n) return
  const add = db.prepare('INSERT INTO categories (name, kind) VALUES (?, ?)')
  for (const row of STARTER) add.run(...row)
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
