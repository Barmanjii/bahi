import '@fontsource-variable/anek-latin/wght.css'
import '@fontsource/kalam/latin-ext-400.css'
import '@fontsource/kalam/latin-ext-700.css'
import '@fontsource/kalam/latin-400.css'
import '@fontsource/kalam/latin-700.css'
import './style.css'
import { StrictMode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { drawn, PLAIN_LOOK } from '../../shared/look.ts'
import type { Book } from '../../shared/look.ts'
import type { Setup, SignedIn } from '../../shared/types.ts'
import { Cover, Slip } from './book.tsx'
import type { Note, Writing } from './book.tsx'
import { BookShelf, lookData, Mini } from './books.tsx'
import { CardPage } from './cards.tsx'
import { ComingUp } from './dues.tsx'
import { MailContext, useMail } from './inbox.tsx'
import { Mark } from './icons.tsx'
import { LoansPage } from './loans.tsx'
import { RepeatingPage } from './repeating.tsx'
import { AddEntry, ImportStatement } from './dialogs.tsx'
import { currentBook, inside, request, setCurrentBook, useData, useRoute } from './lib.ts'
import { SignIn, WhoContext } from './login.tsx'
import { PatternsPage } from './patterns.tsx'
import { InsurancePage } from './policies.tsx'
import { AccountsPage, MonthPage, TransactionsPage, YearPage } from './pages.tsx'
import { SettingsPage } from './settings.tsx'
import { Dialog, LedgerContext, Problem, useLedger } from './ui.tsx'

/** Page, its name, a short name for the phone's bottom bar, and an icon drawn on a 24 unit grid. A page with no short name is under More on phones. */
const NAV = [
  ['month', 'Month', 'Month', 'M4 5h16v15H4zM4 9.5h16M8.5 3v4M15.5 3v4'],
  ['year', 'Year', 'Year', 'M4 20h16M7 20v-8M12 20V5M17 20v-5'],
  ['patterns', 'Spend less', '', 'M4 6l6 6 3.500-3.500L20 15M20 10v5h-5M4 20h16'],
  ['transactions', 'Transactions', 'Entries', 'M4 7h16M4 12h16M4 17h10'],
  ['accounts', 'Cards and accounts', 'Cards', 'M3 6h18v12H3zM3 10h18M6.5 14.5h4'],
  ['repeating', 'Repeating charges', '', 'M19 8A8 8 0 0 0 5 8.5M5 4v4.5h4.500M5 16a8 8 0 0 0 14-.5M19 20v-4.500h-4.500'],
  ['loans', 'Loans', '', 'M4 20h16M5 9.500h14L12 4zM7 10v7M12 10v7M17 10v7'],
  ['insurance', 'Insurance', '', 'M12 3 5 5.5V11c0 4.500 3 8 7 10 4-2 7-5.500 7-10V5.500zM9 11.500l2.200 2.200L15.500 9.500'],
]

const SETTINGS_ICON = 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4'

/** On phones, the pages that have no place in the bottom bar. */
function MorePages({ at }: { at: string }) {
  const { close } = useLedger()
  return (
    <Dialog title="More">
      <ul className="more-pages">{[...NAV.filter(([, , brief]) => !brief), ['settings', 'Settings', '', SETTINGS_ICON] as const].map(([p, label, , icon]) => (
        <li key={p}><a href={`#/${p}`} aria-current={at === p ? 'page' : undefined} onClick={close}><svg viewBox="0 0 24 24" aria-hidden="true"><path d={icon} /></svg>{label}</a></li>
      ))}</ul>
    </Dialog>
  )
}

interface AppProps { books: Book[]; book: Book; reload: () => Promise<void>; turnTo: (id: string) => Promise<void> }

/** One open book. */
function App({ books, book, reload, turnTo }: AppProps) {
  const route = useRoute()
  // A card's own page belongs to Cards and accounts. The inbox was a page of its own once.
  const at = route.page === 'card' ? 'accounts' : route.page === 'inbox' ? 'transactions' : route.page
  const underMore = NAV.some(([p, , brief]) => p === at && !brief)
  const [version, setVersion] = useState(0)
  const [dialog, setDialog] = useState<ReactNode>(null)
  const [note, setNote] = useState<Note | null>(null)
  const [theme, setTheme] = useState(() => localStorage.getItem('theme') ?? '')
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const { data: setup, error } = useData<Setup>('setup', version)
  const changed = useCallback(() => setVersion((v) => v + 1), [])
  const say = useCallback((text: string, writing?: Writing, undo?: () => void) => { setNote((n) => ({ id: (n?.id ?? 0) + 1, text, writing, undo: undo && (() => { setNote(null); undo() }) })); clearTimeout(timer.current); timer.current = setTimeout(() => setNote(null), undo ? 12000 : 5000) }, [])
  const close = useCallback(() => setDialog(null), [])
  const mail = useMail(setup?.mail, changed)
  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem('theme', theme) }, [theme])
  useEffect(() => { document.title = `${NAV.find(([p]) => p === at)?.[1] ?? (route.page === 'settings' ? 'Settings' : 'Month')} | ${book.name}`; scrollTo(0, 0) }, [route.page, at, book.name])
  const ledger = useMemo(() => setup && { books, book, reload, turnTo, setup, version, changed, say, open: setDialog, close }, [books, book, reload, turnTo, setup, version, changed, say, close])
  if (!ledger) return error ? <main className="alone"><Problem text={error} /></main> : null
  const page = {
    card: <CardPage route={route} />, patterns: <PatternsPage />, month: <MonthPage route={route} />, year: <YearPage route={route} />, transactions: <TransactionsPage route={route} />, accounts: <AccountsPage />,
    repeating: <RepeatingPage />, loans: <LoansPage />, inbox: <TransactionsPage route={route} />, insurance: <InsurancePage route={route} />, settings: <SettingsPage route={route} theme={theme} setTheme={setTheme} />,
  }[route.page] ?? <MonthPage route={route} />
  return (
    <LedgerContext value={ledger}><MailContext value={mail}>
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus() }}>Skip to content</a>
      <nav className="spine" aria-label="Main">
        <button className="brand" aria-label={`${book.name}. Your books`} onClick={() => setDialog(<BookShelf />)}><Mini look={book.look} /><span>{book.name}</span><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg></button>
        <ul>{NAV.map(([p, label, brief, icon]) => <li key={p} className={brief ? undefined : 'wide-only'}><a href={`#/${p}`} aria-label={p === 'transactions' && ledger.setup.waiting ? `Transactions, ${ledger.setup.waiting} to check` : label} aria-current={at === p ? 'page' : undefined}><svg viewBox="0 0 24 24" aria-hidden="true"><path d={icon} /></svg><span className="full">{label}</span>{p === 'transactions' && ledger.setup.waiting > 0 && <b className="count">{ledger.setup.waiting}</b>}<span className="brief">{brief}</span></a></li>)}
          <li className="on-phone"><button aria-haspopup="dialog" data-near={underMore || undefined} onClick={() => setDialog(<MorePages at={at} />)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h.01M12 12h.01M19 12h.01" /></svg><span className="brief">More</span></button></li></ul>
        <a className="settings-link" href="#/settings" aria-label="Settings" aria-current={route.page === 'settings' ? 'page' : undefined}><svg viewBox="0 0 24 24" aria-hidden="true"><path d={SETTINGS_ICON} /></svg><span className="full">Settings</span></a>
        <ComingUp />
        <div className="spine-actions">
          <button onClick={() => setDialog(<ImportStatement />)}><span className="full"><Mark name="file" />Add statement</span><span className="brief">+ Statement</span></button>
          <button onClick={() => setDialog(<AddEntry />)} disabled={!ledger.setup.accounts.length}><span className="full"><Mark name="add" />Add entry</span><span className="brief">+ Entry</span></button>
        </div>
      </nav>
      <main id="main" tabIndex={-1}>
        {inside && <p className="demo">This is a demo with made up data. What you change is kept in this browser only. <button className="link" onClick={async () => (await inside!()).startAgain()}>Start again</button></p>}
        {ledger.setup.demo && <p className="demo">You are looking at made up demo data. Changes are lost when the app stops.</p>}
        {page}
      </main>
      {dialog}
      <Cover book={book} />
      <div className="toast" role="status">{note && <Slip key={note.id} note={note} kind={drawn(book.look).pen} />}</div>
    </MailContext></LedgerContext>
  )
}

/** Dresses the page in a book's look, and remembers it so the next start has the right colours at once. */
function dress(data: Record<string, string>) {
  for (const [key, value] of Object.entries(data)) document.documentElement.setAttribute(key, value)
  localStorage.setItem('look', JSON.stringify(data))
}
dress(JSON.parse(localStorage.getItem('look') ?? 'null') ?? lookData(PLAIN_LOOK))

/** Loads the books and opens the one used last. */
function Library() {
  const [books, setBooks] = useState<Book[] | null>(null)
  const [error, setError] = useState('')
  const [who, setWho] = useState<SignedIn | null>(inside ? { on: false, codes: false, me: null } : null)
  const again = useCallback(async () => setWho(await request<SignedIn>('login')), [])
  const reload = useCallback(async () => {
    const all = await request<Book[]>('books')
    if (!all.some((b) => b.id === currentBook())) setCurrentBook(all[0].id)
    setBooks(all)
  }, [])
  const turnTo = useCallback((id: string) => { setCurrentBook(id); return reload() }, [reload])
  const book = books?.find((b) => b.id === currentBook())
  useEffect(() => { if (!inside) again().catch((e: Error) => setError(e.message)) }, [again])
  useEffect(() => {
    const out = () => setWho((w) => ({ on: true, codes: w?.codes === true, me: null }))
    addEventListener('signed-out', out)
    return () => removeEventListener('signed-out', out)
  }, [])
  const asked = who?.on && !who.me, mine = who?.me?.id ?? ''
  // Somebody else's books must not stay on the page, so each person starts from nothing.
  useEffect(() => { setBooks(null); if (who && !asked) reload().catch((e: Error) => setError(e.message)) }, [who === null, asked, mine, reload])
  useLayoutEffect(() => { if (book) dress(lookData(book.look)) }, [book])
  if (asked) return <SignIn codes={who.codes} again={again} />
  if (!book || !who) return error ? <main className="alone"><Problem text={error} /></main> : null
  return <WhoContext value={{ ...who, again }}><App key={`${mine} ${book.id}`} books={books!} book={book} reload={reload} turnTo={turnTo} /></WhoContext>
}

createRoot(document.getElementById('root')!).render(<StrictMode><Library /></StrictMode>)
