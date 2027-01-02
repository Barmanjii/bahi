import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import type { DatabaseSync } from 'node:sqlite'
import { bad } from './http.ts'

/** What opens one mailbox: the Google key it was connected with, and the token Google gave for it. */
export interface Access { key: { id: string; secret: string }; refresh: string }
type All = Record<string, Access>

const held = new WeakMap<DatabaseSync, All>()

/** The file that holds the Gmail access of a book. It lies beside the book and not in it, so that handing somebody the book hands over no mailbox. */
export const accessFile = (book: string) => `${book.replace(/\.db$/, '')}.gmail.json`

/** The access to each mailbox of a book, by its address. A book that came from another computer has none. */
export function readAccess(db: DatabaseSync): All {
  const known = held.get(db), path = db.location()
  if (known || !path) return known ?? {}
  let all: All = {}
  try { all = JSON.parse(readFileSync(accessFile(path), 'utf8')) as All }
  catch (e) {
    if (e instanceof SyntaxError) console.error(`${accessFile(path)} is damaged. Connect Gmail again.`)
    // Any other trouble may pass, and taking it for an empty file would lose every mailbox at the next change.
    else if ((e as NodeJS.ErrnoException).code !== 'ENOENT') { console.error(e); throw bad('The file with the Gmail access could not be read. Try again.') }
  }
  held.set(db, all)
  return all
}

/** Keeps the access to the mailboxes of a book, and removes the file when there is none. */
export function writeAccess(db: DatabaseSync, all: All) {
  const path = db.location(), text = JSON.stringify(all)
  if (text === JSON.stringify(readAccess(db))) return
  if (path) {
    const file = accessFile(path)
    if (text === '{}') rmSync(file, { force: true })
    else {
      // Written beside it first, so that a full disk cannot leave half a file.
      writeFileSync(`${file}.new`, text, { mode: 0o600, flush: true })
      renameSync(`${file}.new`, file)
    }
  }
  held.set(db, all)
}
