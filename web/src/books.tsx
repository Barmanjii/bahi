import { useState } from 'react'
import { CHOICES, DESIGNS, PLAIN_LOOK, TEMPLATES, drawn } from '../../shared/look.ts'
import type { Book, Look } from '../../shared/look.ts'
import { Mark } from './icons.tsx'
import { Pen } from './book.tsx'
import { attempt } from './dialogs.tsx'
import { request } from './lib.ts'
import { Dialog, Field, Form, str, useLedger } from './ui.tsx'

const same = (a: Look, b: Look) => (Object.keys(CHOICES) as (keyof Look)[]).every((k) => a[k] === b[k])

/** The attributes that style.css turns into colours, for the page or for one small drawing of a book. */
export const lookData = (look: Look) => Object.fromEntries(Object.entries(drawn(look)).map(([k, v]) => [`data-${k}`, v]))

/** A small closed book, or a small screen for the digital style. */
export const Mini = ({ look }: { look: Look }) => <span className="mini" {...lookData(look)} aria-hidden="true"><i /></span>

/** A row of ready made designs. */
function Designs({ look, pick }: { look: Look; pick: (look: Look) => void }) {
  return (
    <div className="designs" role="group" aria-label="Design">
      {DESIGNS.map((d) => <button type="button" key={d.name} aria-pressed={same(d.look, look)} onClick={() => pick(d.look)}><Mini look={d.look} />{d.name}</button>)}
    </div>
  )
}

/** Every book, to switch between them or start another. */
export function BookShelf() {
  const { books, book, turnTo, open, close } = useLedger()
  return (
    <Dialog title="Your books">
      <ul className="shelf">{books.map((b) => (
        <li key={b.id}><button aria-current={b.id === book.id || undefined} onClick={() => (b.id === book.id ? close() : turnTo(b.id))}>
          <Mini look={b.look} /><span><b>{b.name}</b><small>{TEMPLATES[b.template].name}{b.id === book.id ? ', open now' : ''}</small></span>
        </button></li>
      ))}</ul>
      <footer><button className="primary" onClick={() => open(<NewBook />)}><Mark name="add" />New book</button></footer>
    </Dialog>
  )
}

export function NewBook() {
  const { turnTo } = useLedger()
  const [look, setLook] = useState(PLAIN_LOOK)
  return (
    <Dialog title="New book">
      <p className="hint">Each book has its own accounts, entries and loans. Nothing is shared between books.</p>
      <Form action="Create book" done="Book created" save={async (f) => turnTo((await request<Book>('books', 'POST', { name: str(f, 'name'), template: str(f, 'template'), look })).id)}>
        <Field label="Name" wide><input name="name" required maxLength={40} autoComplete="off" data-first /></Field>
        <fieldset className="wide templates"><legend>Categories to start with</legend>
          {Object.entries(TEMPLATES).map(([id, t], i) => <label key={id}><input type="radio" name="template" value={id} defaultChecked={i === 0} /><span><b>{t.name}</b><small>{t.about}</small></span></label>)}
        </fieldset>
        <div className="wide field"><span>Design</span><Designs look={look} pick={setLook} /></div>
      </Form>
    </Dialog>
  )
}

export function DeleteBook() {
  const { book, books, turnTo } = useLedger()
  return (
    <Dialog title={`Delete ${book.name}`}>
      <p>The book and everything in it is removed from this computer. Your other books stay. Export a copy first if you may want it back.</p>
      <Form danger action="Delete book" done="Book deleted" save={async (f) => { await request(`books/${book.id}`, 'DELETE', { confirm: str(f, 'confirm') }); await turnTo(books.find((b) => b.id !== book.id)!.id) }}>
        <Field label={`Type ${book.name} to confirm`} wide><input name="confirm" autoComplete="off" data-first /></Field>
      </Form>
    </Dialog>
  )
}

export function RenameBook() {
  const { book, reload } = useLedger()
  return (
    <Dialog title="Rename book">
      <Form action="Save name" done="Name saved" save={async (f) => { await request(`books/${book.id}`, 'PUT', { name: str(f, 'name'), look: book.look }); await reload() }}>
        <Field label="Name" wide><input name="name" defaultValue={book.name} required maxLength={40} autoComplete="off" data-first /></Field>
      </Form>
    </Dialog>
  )
}

/** Choices for how this book looks. Each one is saved as soon as it is picked. */
export function LookChooser() {
  const { book, reload, say } = useLedger()
  const { look } = book
  const pick = (next: Look) => attempt(async () => { await request(`books/${book.id}`, 'PUT', { name: book.name, look: next }); await reload() }, say)
  const shown = (Object.keys(CHOICES) as (keyof Look)[]).filter((k) => look.style !== 'digital' || k === 'style' || k === 'cover')
  return (
    <>
      <Designs look={look} pick={pick} />
      <div className="choices">{shown.map((key) => (
        <fieldset key={key} className={`choice of-${key}`}><legend>{CHOICES[key].label}</legend>
          {Object.entries(CHOICES[key].options).map(([value, label]) => (
            <label key={value}>
              <input type="radio" name={key} value={value} checked={look[key] === value} onChange={() => pick({ ...look, [key]: value })} />
              {key === 'cover' || key === 'ink' || key === 'paper' ? <i className="swatch" {...{ [`data-${key}`]: value }} /> : null}
              {key === 'pen' && value !== 'none' ? <Pen kind={value as Look['pen']} /> : null}
              <span {...(key === 'letters' ? { className: 'sample', 'data-letters': value } : {})}>{label}</span>
            </label>
          ))}
        </fieldset>
      ))}</div>
    </>
  )
}
