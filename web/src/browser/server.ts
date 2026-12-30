import { buildServer } from '../../../server/books.ts'
import { fillDemoShelf } from '../../../server/demo.ts'
import { Shelf } from '../../../server/shelf.ts'
import { forget, load, save } from './node.ts'

const FOLDER = 'books'

async function start() {
  await load()
  const shelf = new Shelf(FOLDER)
  if (!shelf.list().length) fillDemoShelf(shelf)
  return buildServer(shelf)
}
const started = start()

/** Answers a request inside this page, the way the server on a computer would, and saves any change in this browser. */
export async function send(url: string, init: RequestInit): Promise<Response> {
  const app = await started
  const request = new Request(new URL(url, location.origin), init)
  // The server checks where a request came from. These headers cannot be set the usual way in a browser.
  const length = String(new TextEncoder().encode(String(init.body ?? '')).length)
  Object.defineProperty(request, 'headers', { value: new Headers({ host: 'localhost', 'content-type': 'application/json', 'content-length': length }) })
  const response = await app.fetch(request)
  if (init.method !== 'GET' && response.ok) await save()
  return response
}

/** Goes back to the sample data. */
export async function startAgain() {
  await forget()
  location.reload()
}
