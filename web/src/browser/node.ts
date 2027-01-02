/**
 * The few parts of Node that the server uses, made from what a browser has.
 * Only the browser demo uses this file. See vite.config.ts.
 */
import sqlite3InitModule from '@sqlite.org/sqlite-wasm'
import type { Database, PreparedStatement } from '@sqlite.org/sqlite-wasm'

const sqlite = await sqlite3InitModule()
type Value = string | number | null

/** Every saved book, by path. They are read from the browser's storage at the start and written back by `save`. */
const files = new Map<string, Uint8Array>()
const open = new Map<string, DatabaseSync>()

const storage = () => new Promise<IDBDatabase>((resolve, reject) => {
  const asked = indexedDB.open('bahi', 1)
  asked.onupgradeneeded = () => asked.result.createObjectStore('files')
  asked.onsuccess = () => resolve(asked.result)
  asked.onerror = () => reject(asked.error)
})
const inStore = async <T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>) => {
  const db = await storage()
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction('files', mode), asked = work(transaction.objectStore('files'))
      transaction.oncomplete = () => resolve(asked.result)
      transaction.onerror = transaction.onabort = () => reject(transaction.error)
    })
  } finally { db.close() }
}

/** Reads the books this browser saved earlier. */
export async function load() {
  for (const [path, bytes] of await inStore<Map<string, Uint8Array> | undefined>('readonly', (s) => s.get('books')) ?? []) files.set(path, bytes)
}
/** Saves every open book in this browser. */
export async function save() {
  for (const [path, db] of open) files.set(path, db.bytes())
  await inStore('readwrite', (s) => s.put(files, 'books'))
}
/** Forgets everything this browser saved. */
export const forget = () => inStore('readwrite', (s) => s.clear())

class Statement {
  private readonly db: Database
  private readonly statement: PreparedStatement
  constructor(db: Database, sql: string) { this.db = db; this.statement = db.prepare(sql) }
  private rows(values: Value[], limit: number) {
    const rows: Record<string, unknown>[] = []
    try {
      if (values.length) this.statement.bind(values)
      while (rows.length < limit && this.statement.step()) rows.push(this.statement.get({}) as Record<string, unknown>)
    } finally { this.statement.reset(true) }
    return rows
  }
  all(...values: Value[]) { return this.rows(values, Infinity) }
  get(...values: Value[]) { return this.rows(values, 1)[0] }
  run(...values: Value[]) {
    this.rows(values, Infinity)
    return { changes: this.db.changes(), lastInsertRowid: Number(sqlite.capi.sqlite3_last_insert_rowid(this.db.pointer!)) }
  }
}

/** Node's DatabaseSync, on SQLite compiled for the browser. */
export class DatabaseSync {
  private readonly db = new sqlite.oo1.DB(':memory:')
  private readonly statements = new Map<string, Statement>()
  private readonly path: string
  constructor(path: string) {
    this.path = path
    const saved = files.get(path), { capi, wasm } = sqlite
    if (saved) this.db.checkRc(capi.sqlite3_deserialize(this.db.pointer!, 'main', wasm.allocFromTypedArray(saved), saved.length, saved.length, capi.SQLITE_DESERIALIZE_FREEONCLOSE | capi.SQLITE_DESERIALIZE_RESIZEABLE))
    open.set(path, this)
  }
  exec(sql: string) { this.db.exec(sql) }
  prepare(sql: string) {
    let statement = this.statements.get(sql)
    if (!statement) this.statements.set(sql, statement = new Statement(this.db, sql))
    return statement
  }
  bytes() { return sqlite.capi.sqlite3_js_db_export(this.db.pointer!) }
  /** The books here are not files, so nothing is kept beside them. */
  location() { return null }
  close() { open.delete(this.path); this.db.close() }
}

export const mkdirSync = () => undefined
export const chmodSync = () => undefined
/** Only for what is kept beside a book that is a file. */
export const readFileSync = () => { throw new Error('No files in the demo.') }
export const writeFileSync = readFileSync, renameSync = readFileSync
export const readdirSync = (folder: string) => [...files.keys()].filter((p) => p.startsWith(`${folder}/`)).map((p) => p.slice(folder.length + 1))
export const rmSync = (path: string) => { files.delete(path) }
export const join = (...parts: string[]) => parts.join('/')
export const dirname = (path: string) => path.slice(0, path.lastIndexOf('/'))
/** Only for signing in to Google, which the demo refuses. */
export const randomBytes = (n: number): Buffer => { throw new Error(`No ${n} bytes in the demo.`) }
export const randomUUID = () => crypto.randomUUID()
/** The server only needs equal text to give an equal result, so the text itself will do. */
export const createHash = () => {
  let all = ''
  const hash = { update: (text: string) => { all += text; return hash }, digest: () => all }
  return hash
}
