import '@fontsource-variable/anek-latin/standard.css'
import '@fontsource/kalam/devanagari-700.css'
import '@fontsource/kalam/latin-ext-400.css'
import '@fontsource/kalam/latin-ext-700.css'
import '@fontsource/kalam/latin-400.css'
import '@fontsource/kalam/latin-700.css'
import './style.css'
import { StrictMode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import type { Setup } from '../../shared/types.ts'
import { Cover, Slip } from './book.tsx'
import type { Note, Writing } from './book.tsx'
import { AddEntry, ImportStatement } from './dialogs.tsx'
import { useData, useRoute } from './lib.ts'
import { AccountsPage, AppsPage, LoansPage, MonthPage, SettingsPage, TransactionsPage, YearPage } from './pages.tsx'
import { LedgerContext, Problem } from './ui.tsx'

/** Page, its name, a short name for the phone's bottom bar, and an icon drawn on a 24 unit grid. */
const NAV = [
  ['month', 'Month', 'Month', 'M4 5h16v15H4zM4 9.5h16M8.5 3v4M15.5 3v4'],
  ['year', 'Year', 'Year', 'M4 20h16M7 20v-8M12 20V5M17 20v-5'],
  ['transactions', 'Transactions', 'Entries', 'M4 7h16M4 12h16M4 17h10'],
  ['accounts', 'Cards and accounts', 'Cards', 'M3 6h18v12H3zM3 10h18M6.5 14.5h4'],
  ['repeating', 'Repeating charges', 'Repeating', 'M19 8A8 8 0 0 0 5 8.5M5 4v4.5h4.500M5 16a8 8 0 0 0 14-.5M19 20v-4.500h-4.500'],
  ['loans', 'Loans', 'Loans', 'M4 20h16M5 9.500h14L12 4zM7 10v7M12 10v7M17 10v7'],
]

function App() {
  const route = useRoute()
  const [version, setVersion] = useState(0)
  const [dialog, setDialog] = useState<ReactNode>(null)
  const [note, setNote] = useState<Note | null>(null)
  const [theme, setTheme] = useState(() => localStorage.getItem('theme') ?? '')
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const { data: setup, error } = useData<Setup>('setup', version)
  const changed = useCallback(() => setVersion((v) => v + 1), [])
  const say = useCallback((text: string, writing?: Writing) => { setNote((n) => ({ id: (n?.id ?? 0) + 1, text, writing })); clearTimeout(timer.current); timer.current = setTimeout(() => setNote(null), 5000) }, [])
  const close = useCallback(() => setDialog(null), [])
  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem('theme', theme) }, [theme])
  useEffect(() => { document.title = `${NAV.find(([p]) => p === route.page)?.[1] ?? (route.page === 'settings' ? 'Settings' : 'Month')} | Bahi`; scrollTo(0, 0) }, [route.page])
  const ledger = useMemo(() => setup && { setup, version, changed, say, open: setDialog, close }, [setup, version, changed, say, close])
  if (!ledger) return error ? <main className="alone"><Problem text={error} /></main> : null
  const page = {
    month: <MonthPage route={route} />, year: <YearPage route={route} />, transactions: <TransactionsPage route={route} />, accounts: <AccountsPage />,
    repeating: <AppsPage />, loans: <LoansPage />, settings: <SettingsPage theme={theme} setTheme={setTheme} />,
  }[route.page] ?? <MonthPage route={route} />
  return (
    <LedgerContext value={ledger}>
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus() }}>Skip to content</a>
      <nav className="spine" aria-label="Main">
        <p className="brand">Bahi</p>
        <ul>{NAV.map(([p, label, brief, icon]) => <li key={p}><a href={`#/${p}`} aria-label={label} aria-current={route.page === p ? 'page' : undefined}><svg viewBox="0 0 24 24" aria-hidden="true"><path d={icon} /></svg><span className="full">{label}</span><span className="brief">{brief}</span></a></li>)}</ul>
        <a className="settings-link" href="#/settings" aria-current={route.page === 'settings' ? 'page' : undefined}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4" /></svg>Settings</a>
        <div className="spine-actions">
          <button onClick={() => setDialog(<ImportStatement />)}><span className="full">Add statement</span><span className="brief">+ Statement</span></button>
          <button onClick={() => setDialog(<AddEntry />)} disabled={!ledger.setup.accounts.length}><span className="full">Add entry</span><span className="brief">+ Entry</span></button>
        </div>
      </nav>
      <main id="main" tabIndex={-1}>
        {ledger.setup.demo && <p className="demo">You are looking at made up demo data. Changes are lost when the app stops.</p>}
        {page}
      </main>
      {dialog}
      <Cover />
      <div className="toast" role="status">{note && <Slip key={note.id} note={note} />}</div>
    </LedgerContext>
  )
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
