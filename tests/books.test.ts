import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { DESIGNS, PLAIN_LOOK, TEMPLATES, readLook } from '../shared/look.ts'
import { buildServer } from '../server/books.ts'
import { Shelf } from '../server/shelf.ts'

/** A shelf with one book on it, and a small client around the whole server. */
function fresh(folder: string | null = null) {
  const shelf = new Shelf(folder)
  if (!shelf.list().length) shelf.create('Home', 'personal', PLAIN_LOOK)
  const app = buildServer(shelf)
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const r = await app.request(`http://localhost${path}`, { method, headers: { host: 'localhost:4321', 'content-type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined })
    return { status: r.status, json: await r.json() as any }
  }
  return { shelf, call }
}

test('books do not see each other', async () => {
  const { call } = fresh()
  const shop = (await call('POST', '/api/books', { name: 'Shop', template: 'business', look: DESIGNS[1].look })).json
  assert.equal((await call('POST', `/api/book/${shop.id}/accounts`, { name: 'Shop Bank', kind: 'bank' })).status, 200)
  assert.equal((await call('GET', '/api/book/home/setup')).json.accounts.length, 0)
  assert.equal((await call('GET', `/api/book/${shop.id}/setup`)).json.accounts[0].name, 'Shop Bank')
})

test('every template can count card bills and transfers, and brings its own categories', async () => {
  const { call } = fresh()
  for (const template of Object.keys(TEMPLATES)) {
    const book = (await call('POST', '/api/books', { name: template, template, look: PLAIN_LOOK })).json
    const names = (await call('GET', `/api/book/${book.id}/setup`)).json.categories.map((c: any) => c.name)
    for (const needed of ['Card bills', 'Own transfers']) assert.ok(names.includes(needed), `${template} has ${needed}`)
    assert.equal(names.includes('Sales'), template === 'business')
  }
})

test('emptying a book brings back the categories of its own template', async () => {
  const { call } = fresh()
  const { id } = (await call('POST', '/api/books', { name: 'Shop', template: 'business', look: PLAIN_LOOK })).json
  await call('POST', `/api/book/${id}/delete_everything`, { confirm: 'delete' })
  assert.ok((await call('GET', `/api/book/${id}/setup`)).json.categories.some((c: any) => c.name === 'Sales'))
})

test('names, looks and entries are still there after a restart, and a deleted book leaves no file', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'bahi-'))
  const first = fresh(folder)
  const { id } = (await first.call('POST', '/api/books', { name: '../Dad & Mum', template: 'household', look: DESIGNS[2].look })).json
  assert.equal(id, 'dad-mum')
  await first.call('PUT', `/api/books/${id}`, { name: 'Parents', look: DESIGNS[3].look })
  first.shelf.get('home')!.db.close()
  first.shelf.get(id)!.db.close()
  const again = fresh(folder)
  assert.deepEqual(again.shelf.list().find((b) => b.id === id), { id, name: 'Parents', template: 'household', look: DESIGNS[3].look })
  assert.equal((await again.call('DELETE', `/api/books/${id}`, { confirm: 'wrong' })).status, 400)
  assert.equal((await again.call('DELETE', `/api/books/${id}`, { confirm: 'Parents' })).status, 200)
  assert.equal(existsSync(join(folder, `${id}.db`)), false)
  assert.equal((await again.call('DELETE', '/api/books/home', { confirm: 'Home' })).status, 400, 'the last book stays')
  again.shelf.get('home')!.db.close()
  rmSync(folder, { recursive: true })
})

test('two books with the same name get separate files, also when the name has no Latin letters or is reserved by Windows', async () => {
  const { call } = fresh()
  const ids = []
  for (const name of ['Trip', 'Trip', 'यात्रा', 'Con']) ids.push((await call('POST', '/api/books', { name, template: 'blank', look: PLAIN_LOOK })).json.id)
  assert.deepEqual(ids, ['trip', 'trip-2', 'book', 'book-2'])
})

test('an unknown look falls back, and bad requests are refused', async () => {
  assert.deepEqual(readLook({ cover: 'neon', ink: 'green', pen: 'toString' }), { ...PLAIN_LOOK, ink: 'green' })
  // Every book used to start with handwriting, saved as `hand`. Those now open in the one clean font.
  assert.equal(readLook({ letters: 'hand' }).letters, 'print')
  assert.equal(readLook({ letters: 'script' }).letters, 'script')
  const { call } = fresh()
  assert.equal((await call('POST', '/api/books', { name: 'X', template: 'constructor', look: {} })).status, 400)
  assert.equal((await call('POST', '/api/books', { name: '', template: 'blank', look: {} })).status, 400)
  assert.equal((await call('GET', '/api/book/nobody/setup')).status, 404)
  assert.equal((await call('GET', '/api/books', undefined, { host: 'evil.example' })).status, 403)
  assert.equal((await call('GET', '/api/book/home/setup', undefined, { origin: 'https://evil.example' })).status, 403)
})
