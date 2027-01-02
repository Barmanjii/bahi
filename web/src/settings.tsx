import { useState } from 'react'
import type { ReactNode } from 'react'
import type { Category, ImportedFile, MonthView } from '../../shared/types.ts'
import { DeleteBook, LookChooser, RenameBook } from './books.tsx'
import { DeleteEverything, EditCategory, ImportStatement, RestoreBackup, attempt, limitText, useAct } from './dialogs.tsx'
import { iconFor } from '../../shared/icons.ts'
import { Icon, Mark } from './icons.tsx'
import { api, day, download, inside, monthName, rupees, useData } from './lib.ts'
import type { Route } from './lib.ts'
import { MailSettings } from './inbox.tsx'
import { Profiles } from './login.tsx'
import { KINDS, Money, PageHead, useLedger } from './ui.tsx'

const THEMES = [['', 'Match computer'], ['light', 'Light'], ['dark', 'Dark']] as const

/** A category with a limit, and how much of it this month has used. */
function Limit({ category, limit, spent }: { category: Category; limit: number; spent: number }) {
  const { open } = useLedger()
  const over = spent > limit
  return (
    <li>
      <button className="line" onClick={() => open(<EditCategory category={category} />)}>
        <span className="line-name"><Icon name={iconFor('', category, -1)} /> {category.name}</span>
        <span className="limit"><Money paise={spent} /> <small>of {rupees(limit)}</small></span>
        <span className={over ? 'bar over' : 'bar'}><i style={{ width: `${Math.min(100, Math.max(0, (spent / limit) * 100))}%` }} /></span>
        <span className="line-limit">{over && <b aria-hidden="true">!</b>} {limitText(spent, limit)}</span>
      </button>
    </li>
  )
}

function Categories() {
  const { setup, open, version } = useLedger()
  const month = setup.today.slice(0, 7)
  const { data } = useData<MonthView>(`month/${month}`, version)
  const spent = new Map(data?.spend.map((l) => [l.categoryId, l.total]))
  const limited = setup.categories.filter((c) => c.kind === 'spend' && c.monthlyLimit)
  const groups = Object.entries(KINDS).map(([kind, label]) => ({
    label: kind === 'spend' && limited.length ? 'No limit' : label,
    list: setup.categories.filter((c) => c.kind === kind && !limited.includes(c)),
  })).filter((g) => g.list.length)
  return (
    <section className="block paper">
      <header className="block-head"><h2>Categories and monthly limits</h2><button onClick={() => open(<EditCategory />)}><Mark name="add" />Add category</button></header>
      <p className="hint">{limited.length ? `Used so far in ${monthName(month)}. Open a category to change it.` : 'Open a spending category to give it a monthly limit.'}</p>
      {limited.length > 0 && <ul className="limits">{limited.map((c) => <Limit key={c.id} category={c} limit={c.monthlyLimit!} spent={spent.get(c.id) ?? 0} />)}</ul>}
      <dl className="others">{groups.map((g) => (
        <div key={g.label}><dt>{g.label}</dt><dd>{g.list.map((c) => <button key={c.id} onClick={() => open(<EditCategory category={c} />)}><Icon name={iconFor('', c, -1)} /> {c.name}{c.monthlyLimit ? <small> {rupees(c.monthlyLimit)} a month</small> : null}</button>)}</dd></div>
      ))}</dl>
    </section>
  )
}

function Loaded({ file }: { file: ImportedFile }) {
  const { setup } = useLedger()
  const act = useAct()
  const [sure, setSure] = useState(false)
  const entries = `${file.count.toLocaleString('en-IN')} ${file.count === 1 ? 'entry' : 'entries'}`
  return (
    <Task name={file.name} about={`${entries}, added ${day(file.addedOn, setup.today)}`}>
      {sure ? <button className="danger" onClick={() => act(() => api(`imports/${file.id}`, 'DELETE'), 'Statement removed')}>Yes, remove its {entries}</button>
        : <button onClick={() => setSure(true)}><Mark name="remove" />Remove</button>}
    </Task>
  )
}

/** One thing to do: its name, what it does, and its button. */
function Task({ name, about, children }: { name: string; about: string; children: ReactNode }) {
  return <li><p><b>{name}</b><small>{about}</small></p>{children}</li>
}

/** Categories and limits, how the book looks, the mailboxes and statements that fill it, and its data. */
export function SettingsPage({ route, theme, setTheme }: { route: Route; theme: string; setTheme: (t: string) => void }) {
  const { setup, open, book, books, say } = useLedger()
  return (
    <>
      <PageHead title="Settings" />
      <div className="columns">
        <div>
          <MailSettings cameBack={route.params.get('mail')} />
          <Categories />
          <section className="block paper"><header className="block-head"><h2>Statements loaded</h2><button onClick={() => open(<ImportStatement />)}><Mark name="add" />Add a statement</button></header>
            {setup.imports.length === 0 ? <p className="hint">Each statement you add is listed here, so a wrong one can be taken out again.</p>
              : <ul className="tasks files">{setup.imports.map((i) => <Loaded key={i.id} file={i} />)}</ul>}
          </section>
        </div>
        <div>
          <section className="block paper"><header className="block-head"><h2>How {book.name} looks</h2><button onClick={() => open(<RenameBook />)}>Rename book</button></header>
            <LookChooser />
            <div className="theme"><p><b>Light or dark</b><small>For every book</small></p>
              <div className="switch" role="group" aria-label="Theme">{THEMES.map(([v, l]) => <button key={v} aria-pressed={theme === v} onClick={() => setTheme(v)}>{l}</button>)}</div></div>
          </section>
          {!inside && <Profiles />}
          <section className="block paper"><h2>Your data</h2>
            <p className="hint">{inside ? 'This demo keeps its data in this browser only. Do not put real accounts in it.' : 'Each book is one file on this computer. The file has no password, so keep disk encryption on.'}</p>
            <ul className="tasks">
              <Task name="Export" about="Saves a copy of this book as a file. The copy has no password."><button onClick={() => attempt(download, say)}><Mark name="save" />Export everything</button></Task>
              <Task name="Restore" about="Replaces this book with a copy you exported."><button onClick={() => open(<RestoreBackup />)}><Mark name="back" />Restore a backup</button></Task>
              <Task name="Empty" about={`Removes everything in ${book.name} and keeps the empty book.`}><button className="danger" onClick={() => open(<DeleteEverything />)}><Mark name="remove" />Delete everything</button></Task>
              {books.length > 1 && <Task name="Delete" about={`Removes ${book.name} itself. Your other books stay.`}><button className="danger" onClick={() => open(<DeleteBook />)}><Mark name="remove" />Delete this book</button></Task>}
            </ul>
          </section>
        </div>
      </div>
    </>
  )
}
