import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { disconnectAll, finishConnect } from './gmail.ts'
import { readLook, TEMPLATES } from '../shared/look.ts'
import type { Template } from '../shared/look.ts'
import { bad, protect, readBody, readText } from './http.ts'
import type { Shelf } from './shelf.ts'

/** The whole API: the list of books, and each book's own ledger under /api/book/:id. */
export function buildServer(shelf: Shelf): Hono {
  const app = new Hono()
  protect(app)
  const find = (id: string) => {
    const book = shelf.get(id)
    if (!book) throw new HTTPException(404, { message: 'That book is no longer here. Reload the page.' })
    return book
  }

  app.get('/api/books', (c) => c.json(shelf.list()))
  app.post('/api/books', async (c) => {
    const b = await readBody(c)
    if (!Object.hasOwn(TEMPLATES, String(b.template))) throw bad('Choose what the book starts with.')
    return c.json(shelf.create(readText(b, 'name', 'A name', 40), b.template as Template, readLook(b.look)))
  })
  app.put('/api/books/:id', async (c) => {
    const b = await readBody(c)
    find(c.req.param('id'))
    shelf.change(c.req.param('id'), readText(b, 'name', 'A name', 40), readLook(b.look))
    return c.json({ ok: true })
  })
  app.delete('/api/books/:id', async (c) => {
    const id = c.req.param('id')
    find(id)
    const books = shelf.list()
    if (books.length === 1) throw bad('This is your only book. Make another one before deleting it.')
    if ((await readBody(c)).confirm !== books.find((b) => b.id === id)!.name) throw bad('Type the name of the book to confirm.')
    await disconnectAll(find(id).db)
    shelf.remove(id)
    return c.json({ ok: true })
  })

  // Google sends the person back here. The one time code in `state` ties it to a sign-in that this app started.
  app.get('/gmail', async (c) => c.redirect(await finishConnect(c.req.query('state') ?? '', c.req.query('code'))))

  app.all('/api/book/:id/*', (c) => find(c.req.param('id')).app.fetch(c.req.raw, c.env))
  app.all('/api/*', () => { throw new HTTPException(404, { message: 'Not found.' }) })
  return app
}
