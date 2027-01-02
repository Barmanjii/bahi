import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import type { Book } from '../../shared/look.ts'
import type { Setup } from '../../shared/types.ts'
import { drawn } from '../../shared/look.ts'
import { WritingPen } from './book.tsx'
import type { Writing } from './book.tsx'
import { rupees, toPaise } from './lib.ts'

export interface Ledger { books: Book[]; book: Book; reload: () => Promise<void>; turnTo: (id: string) => Promise<void>; setup: Setup; version: number; changed: () => void; say: (text: string, writing?: Writing, undo?: () => void) => void; open: (dialog: ReactNode) => void; close: () => void }
export const LedgerContext = createContext<Ledger>(null!)
export const useLedger = () => useContext(LedgerContext)

/** True when the open book uses the living thread style. */
export const useThreadStyle = () => drawn(useLedger().book.look).style === 'thread'

/** The top of a page. In the thread style its main figure is set large in gold. */
export function PageHead({ title, tools, label, figure, facts = [], children }: { title: ReactNode; tools?: ReactNode; label?: string; figure?: number | null; facts?: [string, string][]; children?: ReactNode }) {
  if (!useThreadStyle()) return <header className="page-head"><h1>{title}</h1>{tools}</header>
  const big = figure !== undefined && figure !== null
  return (
    <div className={big ? 'weave' : 'weave plain-head'}>
      <header>
        <div className="weave-title"><h1>{title}</h1>{tools}</div>
        {big && <p className="left"><span>{label}</span><strong className="foil">{rupees(figure)}</strong></p>}
        {facts.length > 0 && <dl>{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
      </header>
      {children}
    </div>
  )
}

/** An amount set in figures that line up in columns. */
export const Money = ({ paise, exact = false, sign = false }: { paise: number; exact?: boolean; sign?: boolean }) =>
  <span className="money">{sign && paise > 0 ? '+' : ''}{rupees(paise, exact)}</span>

export const Empty = ({ title, children }: { title: string; children?: ReactNode }) => <div className="empty"><h2>{title}</h2>{children}</div>
export const Problem = ({ text }: { text: string }) => <p className="problem" role="alert">{text}</p>

/** A small book: the title is on its cloth cover, with `stage` drawn under it, and the form is on its page. A native dialog, so focus and Escape behave the way the browser intends. */
export function Dialog({ title, stage, children }: { title: string; stage?: ReactNode; children: ReactNode }) {
  const { close, book } = useLedger()
  const { pen } = drawn(book.look)
  const ref = useRef<HTMLDialogElement>(null)
  const page = useRef<HTMLDivElement>(null)
  const id = useId()
  const typed = useRef(false), held = useRef(false), [asking, setAsking] = useState(false)
  const hold = useCallback((on: boolean) => { held.current = on }, [])
  useEffect(() => {
    ref.current?.showModal()
    // On a touch screen this would push the keyboard over the form before it is read.
    if (matchMedia('(pointer: fine)').matches) page.current?.querySelector<HTMLInputElement>('[data-first=true]')?.focus()
  }, [])
  const leave = () => { if (held.current) return; if (typed.current) setAsking(true); else ref.current?.close() }
  return (
    <dialog ref={ref} aria-labelledby={id} onClose={close} onCancel={(e) => { if (e.target !== ref.current) return; e.preventDefault(); leave() }} onMouseDown={(e) => { if (e.target === ref.current) leave() }}>
      <div className="dialog-body" ref={page} onInput={(e) => { if ((e.target as Element).closest('form .fields')) typed.current = true }}>
        <header><h2 id={id}>{title}</h2><button className="shut" type="button" aria-label="Close" onClick={leave}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 5l10 10M15 5 5 15" /></svg></button></header>
        {stage && <div className="stage">{stage}</div>}
        <div className="dialog-page"><Hold.Provider value={hold}>{children}</Hold.Provider></div>
        {asking && <div className="leave" role="alertdialog" aria-label="Close without saving?"><p>Close without saving?</p><button type="button" ref={focusHere} onClick={() => setAsking(false)}>Keep editing</button><button type="button" className="primary danger" onClick={() => ref.current?.close()}>Discard</button></div>}
        {pen !== 'none' && <WritingPen inside={page} kind={pen} />}
      </div>
    </dialog>
  )
}

/** Moves the focus without moving the page. */
const focusHere = (e: HTMLElement | null) => e?.focus({ preventScroll: true })

/** Keeps the dialog open while something is being saved. */
const Hold = createContext<(on: boolean) => void>(() => {})

/** Runs one thing at a time, and gives whether it is running and why the last one failed. */
export function useSaving() {
  const hold = useContext(Hold), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const run = async (work: () => Promise<void>) => {
    setBusy(true); setError(''); hold(true)
    try { await work() } catch (reason) { setError((reason as Error).message); setBusy(false) }
    hold(false)
  }
  return { busy, error, run }
}

/** A form that shows the server's reason when saving fails and never saves twice. `watch` hears every change as it is typed. `danger` is for one that deletes. */
export function Form({ save, action, done, children, extra, writes, watch, danger }: { watch?: (f: FormData) => void; save: (f: FormData) => Promise<unknown>; action: string; done: string; children: ReactNode; extra?: ReactNode; writes?: (f: FormData) => Writing; danger?: boolean }) {
  const { changed, say, close } = useLedger()
  const { busy, error, run } = useSaving()
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const filled = new FormData(e.currentTarget)
    void run(async () => { await save(filled); changed(); say(done, writes?.(filled)); close() })
  }
  return (
    <form onSubmit={submit} onInput={watch && ((e) => watch(new FormData(e.currentTarget)))}>
      <div className="fields">{children}</div>
      <footer>{error && <Problem text={error} />}{extra}<button className={danger ? 'primary danger' : 'primary'} disabled={busy} aria-busy={busy}>{action}</button></footer>
    </form>
  )
}

/** A button in a dialog that does one thing and closes it. It says in the dialog why it failed. With `sure` it asks once more first. */
export function ActButton({ work, done, sure, disabled, className, children }: { work: () => Promise<unknown>; done: string; sure?: string; disabled?: boolean; className?: string; children: ReactNode }) {
  const { changed, say, close } = useLedger()
  const { busy, error, run } = useSaving()
  const [asked, setAsked] = useState(false)
  const press = () => { if (sure && !asked) setAsked(true); else void run(async () => { await work(); changed(); say(done); close() }) }
  return <>{error && <Problem text={error} />}<button type="button" className={asked ? `${className} sure` : className} disabled={disabled || busy} aria-busy={busy} onClick={press}>{asked ? sure : children}</button></>
}

/** Two or three choices side by side, one of them picked. */
export function Choice<T extends string>({ label, options, value, pick }: { label: string; options: Record<T, string>; value: T; pick: (value: T) => void }) {
  return (
    <div className="switch wide" role="group" aria-label={label}>
      {(Object.entries(options) as [T, string][]).map(([k, text]) => <button type="button" key={k} aria-pressed={k === value} onClick={() => pick(k)}>{text}</button>)}
    </div>
  )
}

/** One labelled field. `big` is for the amount that the whole form is about. */
export function Field({ label, hint, children, wide, big }: { label: string; hint?: string; children: ReactNode; wide?: boolean; big?: boolean }) {
  return <label className={`field${wide || big ? ' wide' : ''}${big ? ' big' : ''}`}><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>
}
export const AmountInput = ({ name, value, required, first }: { name: string; value?: number | null; required?: boolean; first?: boolean }) =>
  <span className="amount-input"><i aria-hidden="true">₹</i><input name={name} inputMode="decimal" autoComplete="off" defaultValue={value === null || value === undefined ? '' : value / 100} required={required} data-first={first} /></span>

/** Reads an amount field. Blank gives null, nonsense gives a clear error. */
export function money(f: FormData, key: string, label: string): number | null {
  const raw = String(f.get(key) ?? '').trim()
  if (!raw) return null
  const n = toPaise(raw)
  if (n === null) throw new Error(`${label} is not a number.`)
  return n
}
export const str = (f: FormData, key: string) => String(f.get(key) ?? '').trim() || null
export const idIn = (f: FormData, key: string) => (f.get(key) ? Number(f.get(key)) : null)

export function AccountSelect({ name, value, only, blank }: { name: string; value?: number | null; only?: string; blank?: string }) {
  const { setup } = useLedger()
  return (
    <select name={name} defaultValue={value ?? ''}>
      {blank && <option value="">{blank}</option>}
      {setup.accounts.filter((a) => (!only || a.kind === only) && (!a.closed || a.id === value)).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
    </select>
  )
}

export const KINDS = { spend: 'Spending', income: 'Income', loan: 'Loan repayment', invest: 'Investment', moved: 'Moved, not counted' } as const

/** Categories grouped by how they count. */
export function CategoryOptions({ blank }: { blank?: string }) {
  const { setup } = useLedger()
  return (
    <>
      {blank && <option value="">{blank}</option>}
      {Object.entries(KINDS).map(([kind, label]) => (
        <optgroup key={kind} label={label}>
          {setup.categories.filter((c) => c.kind === kind).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </optgroup>
      ))}
    </>
  )
}
