import { mkdirSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { Hono } from 'hono'
import { readLook, TEMPLATES } from '../shared/look.ts'
import type { Book, Look, Template } from '../shared/look.ts'
import { accessFile } from './access.ts'
import { buildApp } from './app.ts'
import { openLedger, readSetting, writeSetting } from './db.ts'
import { moveAccess } from './gmail.ts'

/** Windows keeps these names for itself, so they cannot be file names there. */
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/
const ID = /^[a-z0-9][a-z0-9-]{0,39}$/

interface Open { db: DatabaseSync; app: Hono }

/**
 * Every book, each one a separate database file. A book's name and look are
 * stored inside its own file, so moving the file moves everything but the
 * access to Gmail.
 */
export class Shelf {
  private readonly open = new Map<string, Open>()
  private readonly folder: string | null

  /** Without a folder the books live in memory and are gone when the app stops. */
  constructor(folder: string | null) {
    this.folder = folder
    if (!folder) return
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    for (const file of readdirSync(folder)) {
      const id = file.replace(/\.db$/, '')
      if (file.endsWith('.db') && ID.test(id)) this.load(id)
    }
  }

  private path = (id: string) => (this.folder ? join(this.folder, `${id}.db`) : ':memory:')

  private load(id: string, template: Template = 'personal'): Open {
    let db: DatabaseSync
    try { db = openLedger(this.path(id), template) }
    catch (error) { throw new Error(`Could not open ${this.path(id)}. ${(error as Error).message}`) }
    try { moveAccess(db) } catch (error) { console.error(`The Gmail access of ${id} is still in its book. ${(error as Error).message}`) }
    const book = { db, app: buildApp(db, this.folder === null, id) }
    this.open.set(id, book)
    return book
  }

  private read(id: string, db: DatabaseSync): Book {
    const template = readSetting(db, 'template') as Template
    return { id, name: readSetting(db, 'name') ?? id, template: Object.hasOwn(TEMPLATES, template) ? template : 'personal', look: readLook(JSON.parse(readSetting(db, 'look') ?? 'null')) }
  }

  list(): Book[] {
    return [...this.open].map(([id, { db }]) => this.read(id, db)).sort((a, b) => a.name.localeCompare(b.name))
  }

  get(id: string): Open | undefined { return this.open.get(id) }

  create(name: string, template: Template, look: Look): Book {
    const plain = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, 30).replace(/-+$/, '')
    const base = !plain || RESERVED.test(plain) ? 'book' : plain
    let id = base
    for (let n = 2; this.open.has(id); n++) id = `${base}-${n}`
    const { db } = this.load(id, template)
    this.change(id, name, look)
    return this.read(id, db)
  }

  change(id: string, name: string, look: Look) {
    const { db } = this.open.get(id)!
    writeSetting(db, 'name', name)
    writeSetting(db, 'look', JSON.stringify(look))
  }

  /** Closes a book and deletes its file for good. */
  remove(id: string) {
    this.open.get(id)?.db.close()
    this.open.delete(id)
    if (this.folder) for (const file of ['', '-wal', '-shm'].map((end) => this.path(id) + end).concat(accessFile(this.path(id)))) rmSync(file, { force: true })
  }
}
