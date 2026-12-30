import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { addMonths, daysBetween } from '../../shared/dates.ts'
import { loanStatus, payExtra } from '../../shared/loan.ts'
import type { Account, AppRow, Bill, Due, ImportedFile, Line, Loan, MonthView, Transaction, YearView } from '../../shared/types.ts'
import { DeleteBook, LookChooser, RenameBook } from './books.tsx'
import { PaceChart, YearChart } from './charts.tsx'
import { AddBill, AddPayment, DeleteEverything, EditAccount, EditCategory, EditEntry, EditLoan, ImportStatement, RestoreBackup, attempt, limitText } from './dialogs.tsx'
import { api, day, go, inBook, monthName, rupees, useData } from './lib.ts'
import type { Route } from './lib.ts'
import { Leaf, LoansThread, MonthThread, YearThread } from './thread.tsx'
import { CategoryOptions, Empty, KINDS, Money, PageHead, Problem, useLedger, useThreadStyle } from './ui.tsx'

/** Back and forward through months, also with the arrow keys. */
function Stepper({ label, back, next }: { label: string; back: (() => void) | null; next: (() => void) | null }) {
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, select, textarea, dialog') || e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key === 'ArrowLeft') back?.()
      if (e.key === 'ArrowRight') next?.()
    }
    addEventListener('keydown', press)
    return () => removeEventListener('keydown', press)
  })
  return (
    <div className="stepper">
      <button aria-label={`Earlier ${label}`} disabled={!back} onClick={() => back?.()}><svg viewBox="0 0 16 16"><path d="M10 3 5 8l5 5" /></svg></button>
      <button aria-label={`Later ${label}`} disabled={!next} onClick={() => next?.()}><svg viewBox="0 0 16 16"><path d="m6 3 5 5-5 5" /></svg></button>
    </div>
  )
}

/** One line of the ledger page. Rows with a limit carry a bar against it. */
function LedgerLine({ line, month }: { line: Line; month: string }) {
  const over = line.limit !== null && line.total > line.limit
  return (
    <li>
      <button className="line" onClick={() => go('transactions', { month, category: line.categoryId ?? 'none' })}>
        <span className="line-name">{line.name}</span>
        <Money paise={line.total} />
        {line.limit !== null && <>
          <span className={over ? 'bar over' : 'bar'}><i style={{ width: `${Math.min(100, Math.max(0, (line.total / line.limit) * 100))}%` }} /></span>
          <span className="line-limit">{over && <b aria-hidden="true">!</b>} {limitText(line.total, line.limit)}</span>
        </>}
      </button>
    </li>
  )
}

function Side({ title, groups, total, month, empty, children }: { title: string; groups: { name?: string; lines: Line[]; total: number }[]; total: number; month: string; empty: string; children?: ReactNode }) {
  const shown = groups.filter((g) => g.lines.length)
  return (
    <section className="side">
      <h2>{title}</h2>
      {shown.length === 0 && <p className="hint">{empty}</p>}
      {shown.map((g) => (
        <div key={g.name ?? title}>
          {g.name && shown.length > 1 && <h3><span>{g.name}</span><Money paise={g.total} /></h3>}
          <ul>{g.lines.map((l) => <LedgerLine key={l.name} line={l} month={month} />)}</ul>
        </div>
      ))}
      {children}
      <p className="side-total"><span>Total {title.toLowerCase().replace('money ', '')}</span><Money paise={total} /></p>
    </section>
  )
}

function DueList({ dues }: { dues: Due[] }) {
  const { setup, changed, say } = useLedger()
  const account = (id: number | null) => setup.accounts.find((a) => a.id === id)?.name
  const when = (d: Due) => {
    const n = daysBetween(setup.today, d.date)
    return n < 0 ? `${-n} ${n === -1 ? 'day' : 'days'} late` : n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : n < 7 ? `In ${n} days` : day(d.date, setup.today)
  }
  const sum = (ds: Due[]) => ds.reduce((s, d) => s + d.amount, 0)
  const fromBank = dues.filter((d) => !d.onCard), onCard = dues.filter((d) => d.onCard)
  const list = (rows: Due[]) => (
      <ol>
        {rows.map((d) => (
          <li key={`${d.kind}${d.id}${d.name}${d.accountId}`} className={d.date < setup.today ? 'late' : ''}>
            <span className="when">{when(d)}</span>
            <span className="what">{d.name}<small>{d.kind === 'app' ? `Expected on ${account(d.accountId)}` : d.kind === 'loan' ? (account(d.accountId) ? `EMI ${d.onCard ? 'on' : 'from'} ${account(d.accountId)}` : 'EMI') : 'Card bill'}</small></span>
            <span className="how-much"><Money paise={d.amount} />
              {d.kind === 'bill' && <button className="small" onClick={async () => { if (await attempt(() => api(`bills/${d.id}`, 'PATCH', { paid: true }), say)) { changed(); say('Bill marked as paid') } }}>Mark paid</button>}
            </span>
          </li>
        ))}
      </ol>
  )
  return (
    <aside className="dues">
      <h2>To pay by {day(new Date(Date.parse(setup.today) + 31 * 864e5).toISOString().slice(0, 10), setup.today)}</h2>
      {dues.length === 0 ? <p className="hint">Nothing due. Add card bills and loans to see them here before they are late.</p> : <p className="dues-total"><Money paise={sum(fromBank)} /></p>}
      {list(fromBank)}
      {onCard.length > 0 && <details>
        <summary>{rupees(sum(onCard))} more will go on your cards</summary>
        <p className="hint">You pay these later, as part of the card bill.</p>
        {list(onCard)}
      </details>}
    </aside>
  )
}

export function MonthPage({ route }: { route: Route }) {
  const { setup, version, open } = useLedger()
  const threaded = useThreadStyle()
  const month = route.params.get('m') ?? setup.months.filter((m) => m <= setup.today.slice(0, 7)).at(-1)!
  const { data, error } = useData<MonthView>(`month/${month}`, version)
  const step = (by: number) => { const m = addMonths(month, by); return setup.months.includes(m) ? () => go('month', { m }) : null }
  if (!setup.accounts.some((a) => a.count)) return <Start />
  if (error) return <Problem text={error} />
  if (!data) return null
  const t = data.totals
  const running = month === setup.today.slice(0, 7)
  const notes = (
        <>
          {data.uncategorised > 0 && <p><b>{data.uncategorised} {data.uncategorised === 1 ? 'entry is' : 'entries are'} not sorted yet.</b> <button className="link" onClick={() => go('transactions', { month, category: 'none' })}>Sort {data.uncategorised === 1 ? 'it' : 'them'}</button></p>}
          {data.hiddenCardSpend > 0 && <p><b>{rupees(data.hiddenCardSpend)} of card bills paid, with no card statement loaded.</b> What those cards bought is missing from this page. <button className="link" onClick={() => open(<ImportStatement />)}>Add a card statement</button></p>}
          {data.moved.length > 0 && (
            <details>
              <summary>Moved, not counted</summary>
              <table className="plain"><thead><tr><th>Kind</th><th className="right">Came in</th><th className="right">Went out</th></tr></thead>
                <tbody>{data.moved.map((m) => <tr key={m.name}><td>{m.name}</td><td className="right">{m.in ? <Money paise={m.in} /> : ''}</td><td className="right">{m.out ? <Money paise={m.out} /> : ''}</td></tr>)}</tbody></table>
              <p className="hint">Own transfers, card bills, and money lent or borrowed would be counted twice or are not yours to keep.</p>
            </details>
          )}
        </>
  )
  const inSide = <Side title="Money in" groups={[{ lines: data.income, total: t.in }]} total={t.in} month={month} empty="No income recorded this month.">
    {!threaded && <PaceChart view={data} />}
    <div className="notes">{notes}</div>
  </Side>
  const outSide = <Side title="Money out" groups={[{ name: 'Spending', lines: data.spend, total: t.spend }, { name: 'Loan repayments', lines: data.loan, total: t.loan }, { name: 'Invested', lines: data.invest, total: t.invest }]} total={t.spend + t.loan + t.invest} month={month} empty="Nothing spent this month." />
  const head = (
    <PageHead key={data.month} title={<>{monthName(month)} <span>{month.slice(0, 4)}</span></>} tools={<Stepper label="month" back={step(-1)} next={step(1)} />}
      label={t.left < 0 ? 'Short by' : running ? 'Left so far this month' : 'Left over'} figure={Math.abs(t.left)} facts={[['Came in', rupees(t.in)], ['Went out', rupees(t.spend + t.loan + t.invest)]]}>
      <MonthThread view={data} />
    </PageHead>
  )
  if (threaded) return (
    <>
      {head}
      <div className="spread">
        <article className="ledger" aria-label={`Ledger for ${monthName(month)}`}><div className="sides">{outSide}{inSide}</div><Leaf month={data.month} /></article>
        <DueList dues={data.dues} />
      </div>
    </>
  )
  return (
    <>
      {head}
      <div className="month-grid">
        <article className="ledger" aria-label={`Ledger for ${monthName(month)}`}>
          <div className="sides">
            {inSide}
            {outSide}
          </div>
          <div className={t.left < 0 ? 'balance short' : 'balance'}>
            <span>{t.left < 0 ? 'Short by' : running ? 'Left so far' : 'Left over'}</span>
            <strong><Money paise={Math.abs(t.left)} /></strong>
          </div>
        </article>
        <DueList dues={data.dues} />
      </div>
    </>
  )
}

function Start() {
  const { open } = useLedger()
  return (
    <Empty title="Start with one statement">
      <p>Download a CSV from your bank or card, add it here, and this page fills in. Everything stays in one file on this computer.</p>
      <p className="row-actions"><button className="primary" onClick={() => open(<EditAccount />)}>Add an account</button><button onClick={() => open(<ImportStatement />)}>Add a statement</button><button onClick={() => open(<RestoreBackup />)}>Restore a backup</button></p>
    </Empty>
  )
}

/** What is held against what is owed, using only numbers the app actually has. */
function useStanding() {
  const { setup } = useLedger()
  const open = setup.accounts.filter((a) => !a.closed)
  const banks = open.filter((a) => a.kind !== 'card'), known = banks.filter((a) => a.balance !== null)
  return {
    held: known.length ? known.reduce((s, a) => s + a.balance!, 0) : null,
    missing: known.length ? banks.length - known.length : 0,
    cards: setup.bills.filter((b) => !b.paidOn).reduce((s, b) => s + b.total - b.paid, 0) + open.reduce((s, a) => s + Math.max(0, a.sinceBill ?? 0), 0),
    loans: setup.loans.filter((l) => l.direction === 'borrowed')
      .reduce((s, l) => s + Math.max(0, l.emi ? loanStatus({ ...l, emi: l.emi }, l.payments, setup.today).outstanding : l.principal - l.payments.reduce((p, x) => p + x.amount, 0)), 0),
  }
}

function Standing() {
  const { held, missing, cards, loans } = useStanding()
  if (held === null && !cards && !loans) return null
  return (
    <dl className="standing">
      <div><dt>In your accounts</dt><dd>{held !== null ? <Money paise={held} /> : 'Not known yet'}</dd>{missing > 0 && <small>{missing} without an opening balance</small>}</div>
      <div><dt>Owed on cards</dt><dd><Money paise={cards} /></dd></div>
      <div><dt>Owed on loans</dt><dd><Money paise={loans} /></dd></div>
    </dl>
  )
}

function PastBill({ bill }: { bill: Bill }) {
  const { setup, changed, say } = useLedger()
  const late = (bill.paidOn ?? setup.today) > bill.dueDate
  const act = async (work: () => Promise<unknown>, done: string) => { if (await attempt(work, say)) { changed(); say(done) } }
  return (
    <li><Money paise={bill.total} /><span className={late ? 'late-bill' : ''}>{bill.paidOn ? `Paid ${day(bill.paidOn, setup.today)}${late ? ', late' : ''}` : `Unpaid, was due ${day(bill.dueDate, setup.today)}`}</span>
      {bill.marked && <button className="link" onClick={() => act(() => api(`bills/${bill.id}`, 'PATCH', { paid: false }), 'Bill marked as not paid')}>Not paid</button>}
      <button className="link" onClick={() => act(() => api(`bills/${bill.id}`, 'DELETE'), 'Bill removed')}>Remove</button></li>
  )
}

export function AccountsPage() {
  const { setup, open, changed, say } = useLedger()
  const card = (a: Account) => {
    const bill = setup.bills.find((b) => b.accountId === a.id && !b.paidOn)
    const past = setup.bills.filter((b) => b.accountId === a.id && b !== bill)
    const used = (bill ? bill.total - bill.paid : 0) + (a.sinceBill ?? 0)
    return (
      <li key={a.id} className="card">
        <button className="card-face" onClick={() => open(<EditAccount account={a} />)}><strong>{a.name}</strong><span>{a.last4 ? `ends ${a.last4}` : 'Add last four digits'}</span></button>
        <dl>
          <div className={bill && bill.dueDate < setup.today ? 'overdue' : ''}><dt>{bill ? `Bill ${bill.dueDate < setup.today ? 'was due' : 'due'} ${day(bill.dueDate, setup.today)}` : 'Bill'}</dt><dd>{bill ? <Money paise={bill.total - bill.paid} exact /> : 'None waiting'}
            {bill && bill.paid > 0 && <small>{rupees(bill.paid)} of {rupees(bill.total)} paid</small>}{bill && !bill.paid && bill.minimum && <small>Minimum {rupees(bill.minimum)}</small>}</dd></div>
          <div><dt>Spent since the last bill</dt><dd>{a.sinceBill === null ? 'Add a bill to see' : <Money paise={a.sinceBill} exact />}</dd></div>
          <div><dt>Limit used</dt><dd>{a.creditLimit && a.sinceBill !== null ? `${Math.max(0, Math.round((used / a.creditLimit) * 100))}% of ${rupees(a.creditLimit)}` : a.creditLimit ? 'Add a bill to see' : 'Add the limit to see'}</dd></div>
        </dl>
        <p className="row-actions">
          {bill && <button onClick={async () => { if (await attempt(() => api(`bills/${bill.id}`, 'PATCH', { paid: true }), say)) { changed(); say('Bill marked as paid') } }}>Mark paid</button>}
          <button onClick={() => open(<AddBill accountId={a.id} />)}>Add bill</button>
          <button onClick={() => go('transactions', { account: a.id })}>See entries</button>
        </p>
        {past.length > 0 && <details><summary>Earlier bills ({past.length})</summary><ul className="simple">{past.map((b) => <PastBill key={b.id} bill={b} />)}</ul></details>}
      </li>
    )
  }
  const threaded = useThreadStyle(), stand = useStanding()
  const open_ = setup.accounts.filter((a) => !a.closed), closed = setup.accounts.filter((a) => a.closed)
  const banks = open_.filter((a) => a.kind !== 'card'), cards = open_.filter((a) => a.kind === 'card')
  return (
    <>
      <PageHead title="Cards and accounts" tools={<button className="primary" onClick={() => open(<EditAccount />)}>Add account or card</button>} figure={stand.held}
        label={stand.missing ? `In your accounts, ${stand.missing} without an opening balance` : 'In your accounts'} facts={setup.accounts.length ? [['Owed on cards', rupees(stand.cards)], ['Owed on loans', rupees(stand.loans)]] : []} />
      {setup.accounts.length === 0 && <Empty title="No accounts yet"><p>Add each bank account and credit card you use. Only the last four digits are ever stored.</p></Empty>}
      {setup.accounts.length > 0 && !threaded && <Standing />}
      {cards.length > 0 && <section className="block"><h2>Credit cards</h2><ul className="cards">{cards.map(card)}</ul></section>}
      {banks.length > 0 && (
        <section className="block"><h2>Bank accounts and cash</h2>
          <div className="scroll"><table className="sheet banks"><thead><tr><th>Account</th><th className="right">Balance</th><th>Loaded</th><th /></tr></thead>
            <tbody>{banks.map((a) => (
              <tr key={a.id}><td><strong>{a.name}</strong>{a.last4 && <small> ends {a.last4}</small>}</td>
                <td className="right">{a.balance === null ? <button className="link" onClick={() => open(<EditAccount account={a} />)}>Set opening balance</button> : <Money paise={a.balance} exact />}</td>
                <td>{a.count ? `${a.count.toLocaleString('en-IN')} ${a.count === 1 ? 'entry' : 'entries'}, up to ${day(a.lastDate!, setup.today)}` : 'None yet'}</td>
                <td className="right"><button onClick={() => go('transactions', { account: a.id })}>See entries</button> <button onClick={() => open(<EditAccount account={a} />)}>Edit</button></td></tr>
            ))}</tbody></table></div>
        </section>
      )}
      {closed.length > 0 && <section className="block"><h2>Closed</h2><ul className="simple">{closed.map((a) => <li key={a.id}><button className="link" onClick={() => open(<EditAccount account={a} />)}>{a.name}</button></li>)}</ul></section>}
    </>
  )
}

export function TransactionsPage({ route }: { route: Route }) {
  const { setup, version, open } = useLedger()
  const p = route.params
  const now = { month: p.get('month') ?? '', account: p.get('account') ?? '', category: p.get('category') ?? '', q: p.get('q') ?? '' }
  const [q, setQ] = useState(now.q)
  const [more, setMore] = useState<Transaction[]>([])
  const search = useRef<HTMLInputElement>(null)
  const path = `transactions?${new URLSearchParams(now)}`
  const { data, error } = useData<{ count: number; in: number; out: number; rows: Transaction[] }>(path, version)
  useEffect(() => setMore([]), [path, version])
  useEffect(() => setQ(now.q), [now.q])
  useEffect(() => { const t = setTimeout(() => { if (q !== now.q) go('transactions', { ...now, q }) }, 250); return () => clearTimeout(t) })
  useEffect(() => {
    const press = (e: KeyboardEvent) => { if (e.key === '/' && !(e.target as HTMLElement).closest('input, select, dialog')) { e.preventDefault(); search.current?.focus() } }
    addEventListener('keydown', press)
    return () => removeEventListener('keydown', press)
  }, [])
  const rows = [...(data?.rows ?? []), ...more]
  const names = useMemo(() => ({ account: new Map(setup.accounts.map((a) => [a.id, a.name])), category: new Map(setup.categories.map((c) => [c.id, c.name])) }), [setup])
  const years = [...new Set(setup.months.map((m) => m.slice(0, 4)))].reverse()
  const filtered = now.month || now.account || now.category || now.q
  return (
    <>
      <PageHead title="Transactions" />
      <div className="filters">
        <input ref={search} type="search" placeholder="Search a name, note or amount" aria-label="Search" title="Press / to search" value={q} onChange={(e) => setQ(e.target.value)} />
        <select aria-label="Month" value={now.month} onChange={(e) => go('transactions', { ...now, month: e.target.value })}>
          <option value="">All time</option>
          {years.map((y) => <optgroup key={y} label={y}><option value={y}>All of {y}</option>{setup.months.filter((m) => m.startsWith(y)).reverse().map((m) => <option key={m} value={m}>{monthName(m)} {y}</option>)}</optgroup>)}
        </select>
        <select aria-label="Account" value={now.account} onChange={(e) => go('transactions', { ...now, account: e.target.value })}><option value="">All accounts</option>{setup.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
        <select aria-label="Category" value={now.category} onChange={(e) => go('transactions', { ...now, category: e.target.value })}><option value="">All categories</option><option value="none">Not sorted yet</option><CategoryOptions /></select>
        {filtered && <button onClick={() => go('transactions')}>Clear</button>}
      </div>
      {error && <Problem text={error} />}
      {data && data.count === 0 && <Empty title={filtered ? 'Nothing matches' : 'No entries yet'}><p>{filtered ? 'Try a shorter search or clear the filters.' : 'Add a statement or an entry to begin.'}</p></Empty>}
      {data && data.count > 0 && <>
        <p className="sum-line">{data.count.toLocaleString('en-IN')} {data.count === 1 ? 'entry' : 'entries'}, <Money paise={data.in} /> in and <Money paise={data.out} /> out{!now.account && !now.category && ', with moves between your own accounts'}</p>
        <table className="sheet entries">
          <thead><tr><th>Date</th><th>Paid to or from</th><th>Category</th><th>Account</th><th className="right">Amount</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id} onClick={() => open(<EditEntry entry={r} />)}>
              <td className="date">{day(r.date, setup.today)}</td>
              <td className="who"><button className="bare">{r.merchant}</button><small>{r.note ?? r.description}</small></td>
              <td className={r.categoryId ? 'cat' : 'cat unsorted'}>{r.categoryId ? names.category.get(r.categoryId) : 'Not sorted yet'}</td>
              <td className="acc">{names.account.get(r.accountId)}</td>
              <td className={r.amount > 0 ? 'right amt plus' : 'right amt'}><Money paise={r.amount} exact sign /></td>
            </tr>
          ))}</tbody>
        </table>
        {rows.length < data.count && <p className="more"><button onClick={async () => setMore([...more, ...(await api<{ rows: Transaction[] }>(`${path}&offset=${rows.length}`)).rows])}>Show more</button></p>}
      </>}
    </>
  )
}

const EVERY = { week: 'week', month: 'month', year: 'year' }

/** The map of which app charges which card or account. */
export function AppsPage() {
  const { setup, version } = useLedger()
  const threaded = useThreadStyle()
  const { data, error } = useData<AppRow[]>('apps', version)
  if (error) return <Problem text={error} />
  if (!data) return null
  const active = data.filter((a) => a.active), stopped = data.filter((a) => !a.active)
  const monthly = (rows: AppRow[]) => rows.reduce((s, a) => s + (a.every === 'month' ? a.usual : a.every === 'year' ? a.usual / 12 : (a.usual * 52) / 12), 0)
  const groups = setup.accounts.map((a) => ({ account: a, rows: active.filter((r) => r.accountId === a.id) })).filter((g) => g.rows.length)
  return (
    <>
      <PageHead title="Repeating charges" tools={!threaded && active.length > 0 && <p className="head-note">About <b>{rupees(monthly(active))}</b> a month</p>}
        label="About this much every month" figure={active.length ? Math.round(monthly(active)) : null} facts={active.length ? [['Charges', String(active.length)], ['In a year', rupees(Math.round(monthly(active) * 12))]] : []} />
      {data.length === 0 && <Empty title="No repeating charges found yet"><p>Three monthly payments to the same app, at about the same price, are enough to show up here.</p></Empty>}
      <div className="app-map">
        {groups.map(({ account, rows }) => (
          <section key={account.id} className="app-group">
            <h2><span>{account.name}</span><small>{rupees(monthly(rows))} a month</small></h2>
            <ul>{rows.map((r) => (
              <li key={r.merchant}><button className="app" onClick={() => go('transactions', { account: r.accountId, q: r.merchant })}>
                <span className="app-name">{r.merchant}<small>{r.next < setup.today ? 'Was expected' : 'Next'} around {day(r.next, setup.today)}</small></span>
                <span className="app-cost"><Money paise={r.usual} /><small>a {EVERY[r.every]}</small></span>
                {Math.abs(r.change) >= r.usual * 0.05 && <span className={r.change > 0 ? 'moved-up' : 'moved-down'}>{r.change > 0 ? 'Went up' : 'Went down'} by {rupees(Math.abs(r.change))} on {day(r.last, setup.today)}</span>}
              </button></li>
            ))}</ul>
          </section>
        ))}
      </div>
      {stopped.length > 0 && (
        <details className="block"><summary>Stopped charging ({stopped.length})</summary>
          <div className="scroll"><table className="sheet"><tbody>{stopped.map((r) => <tr key={`${r.accountId}${r.merchant}`}><td>{r.merchant}</td><td>{setup.accounts.find((a) => a.id === r.accountId)?.name}</td><td className="right"><Money paise={r.usual} /> a {EVERY[r.every]}</td><td className="right">Last on {day(r.last, setup.today)}</td></tr>)}</tbody></table></div>
        </details>
      )}
      <p className="hint block">Worked out from payments already made. A new autopay shows up after it has charged a few times.</p>
    </>
  )
}

function LoanCard({ loan }: { loan: Loan }) {
  const { setup, open, changed, say } = useLedger()
  const [extra, setExtra] = useState(1000)
  const [sure, setSure] = useState(false)
  const repaid = loan.payments.reduce((s, p) => s + p.amount, 0)
  const terms = loan.emi ? { ...loan, emi: loan.emi } : null
  const s = terms && loanStatus(terms, loan.payments, setup.today)
  const left = s ? s.outstanding : loan.principal - repaid
  const plan = terms && s && s.instalmentsLeft > 1 && loan.rate > 0 ? payExtra(terms, loan.payments, setup.today, extra * 100) : null
  const done = Math.min(100, Math.max(0, (1 - left / loan.principal) * 100))
  const total = s ? s.instalmentsPaid + s.instalmentsLeft : 0
  return (
    <article className="loan">
      <header><h2>{loan.name}</h2><span>{loan.direction === 'lent' ? 'You lent' : loan.rate ? `${loan.rate}% a year` : 'No interest'}</span></header>
      <p className="loan-left"><Money paise={left} /> <span>{left <= 0 ? 'Cleared' : loan.direction === 'lent' ? `still to come back, of ${rupees(loan.principal)}` : `left of ${rupees(loan.principal)}`}</span></p>
      {total > 0 && total <= 84
        ? <div className="ticks" role="img" aria-label={`${s!.instalmentsPaid} of ${total} instalments paid`}>{Array.from({ length: total }, (_, i) => <i key={i} className={i < s!.instalmentsPaid ? 'paid' : ''} />)}</div>
        : <div className="bar big"><i style={{ width: `${done}%` }} /></div>}
      {s?.neverEnds && <Problem text="This EMI does not cover the interest, so the loan never ends. Check the numbers." />}
      {s && !s.neverEnds && (
        <dl className="facts">
          <div><dt>EMI</dt><dd><Money paise={loan.emi!} /></dd></div>
          <div><dt>Next</dt><dd>{s.next ? day(s.next.date, setup.today) : 'None'}</dd></div>
          <div><dt>Paid</dt><dd>{s.instalmentsPaid} of {total}</dd></div>
          <div><dt>Ends</dt><dd>{s.endsOn ? `${monthName(s.endsOn.slice(0, 7))} ${s.endsOn.slice(0, 4)}` : ''}</dd></div>
          {loan.rate > 0 && <><div><dt>Interest so far</dt><dd><Money paise={s.paidInterest} /></dd></div><div><dt>Interest to come</dt><dd><Money paise={s.interestLeft} /></dd></div></>}
        </dl>
      )}
      {plan && (
        <div className="extra">
          <label>Pay extra each month <b>{rupees(extra * 100)}</b><input type="range" min={500} max={Math.max(5000, Math.ceil(loan.emi! / 50000) * 500)} step={500} value={extra} onChange={(e) => setExtra(Number(e.target.value))} /></label>
          <p>Ends <b>{plan.monthsSaved} {plan.monthsSaved === 1 ? 'month' : 'months'} sooner</b> and saves <b>{rupees(plan.interestSaved)}</b> in interest, before any charge your bank takes for early payment.</p>
        </div>
      )}
      {loan.payments.length > 0 && <details><summary>{loan.direction === 'lent' ? 'Money returned' : terms ? 'Extra payments' : 'Payments'} ({rupees(repaid)})</summary><ul className="simple">{loan.payments.map((p) => <li key={p.id}><span>{day(p.date, setup.today)}</span><Money paise={p.amount} /><button className="link" onClick={async () => { if (await attempt(() => api(`loan_payments/${p.id}`, 'DELETE'), say)) changed() }}>Remove</button></li>)}</ul></details>}
      <p className="row-actions">
        <button onClick={() => open(<AddPayment loanId={loan.id} title={loan.direction === 'lent' ? 'Money returned' : terms ? 'Extra payment' : 'Payment'} />)}>{loan.direction === 'lent' ? 'Add money returned' : terms ? 'Add extra payment' : 'Add payment'}</button>
        <button onClick={() => open(<EditLoan loan={loan} />)}>Edit</button>
        {sure ? <button className="danger" onClick={async () => { if (await attempt(() => api(`loans/${loan.id}`, 'DELETE'), say)) { changed(); say('Loan deleted') } }}>Yes, delete this loan</button> : <button className="danger" onClick={() => setSure(true)}>Delete</button>}
      </p>
    </article>
  )
}

export function LoansPage() {
  const { setup, open } = useLedger()
  const { loans } = useStanding()
  const owed = setup.loans.filter((l) => l.direction === 'borrowed'), lent = setup.loans.filter((l) => l.direction === 'lent')
  return (
    <>
      <PageHead title="Loans" tools={<button className="primary" onClick={() => open(<EditLoan />)}>Add a loan</button>} label="Left to repay" figure={owed.length ? loans : null}
        facts={owed.length ? [['Every month', rupees(owed.reduce((s, l) => s + (l.emi && loanStatus({ ...l, emi: l.emi }, l.payments, setup.today).instalmentsLeft ? l.emi : 0), 0))]] : []}>
        {owed.length > 0 && <LoansThread loans={owed} />}
      </PageHead>
      {setup.loans.length === 0 && <Empty title="No loans added"><p>Add bank loans, EMIs, and money borrowed from or lent to friends. You will see what is left, when it ends, and what paying extra saves.</p></Empty>}
      {owed.length > 0 && <section className="block"><h2>You owe</h2><div className="loans">{owed.map((l) => <LoanCard key={l.id} loan={l} />)}</div><p className="hint">Every EMI due up to today is taken as paid.</p></section>}
      {lent.length > 0 && <section className="block"><h2>Owed to you</h2><div className="loans">{lent.map((l) => <LoanCard key={l.id} loan={l} />)}</div></section>}
    </>
  )
}

export function YearPage({ route }: { route: Route }) {
  const { setup, version } = useLedger()
  const threaded = useThreadStyle()
  const april = localStorage.getItem('year') === 'april'
  const holds = (month: string) => String(Number(month.slice(0, 4)) - (april && month.slice(5) < '04' ? 1 : 0))
  const years = [...new Set(setup.months.map(holds))]
  const [, redraw] = useState(0)
  const year = route.params.get('y') ?? holds(setup.today.slice(0, 7))
  const { data, error } = useData<YearView>(`year/${year}?first=${april ? 4 : 1}`, version)
  const start = (from: string) => { localStorage.setItem('year', from); redraw((n) => n + 1); go('year') }
  if (error) return <Problem text={error} />
  if (!data) return null
  const step = (by: number) => { const y = String(Number(year) + by); return years.includes(y) ? () => go('year', { y }) : null }
  const sum = (k: 'in' | 'spend' | 'loan' | 'invest') => data.months.reduce((s, m) => s + m[k], 0)
  const total = { in: sum('in'), spend: sum('spend'), loan: sum('loan'), invest: sum('invest') }
  const left = total.in - total.spend - total.loan - total.invest
  const count = data.months.filter((m) => m.hasData).length
  const cell = (v: number, has: boolean) => (has ? (v ? Math.round(v / 100).toLocaleString('en-IN').replace('-', '−') : '0') : '')
  return (
    <>
      <PageHead key={`${data.label}${april}`} title={data.label} label={left < 0 ? 'Short by' : year === holds(setup.today.slice(0, 7)) ? 'Kept so far this year' : 'Kept'} figure={count ? Math.abs(left) : null}
        facts={count ? [['Came in', rupees(total.in)], ['Spent', rupees(total.spend)], ['To loans', rupees(total.loan)], ['Invested', rupees(total.invest)]] : []}
        tools={<div className="head-tools">
          <div className="switch" role="group" aria-label="Year starts in"><button aria-pressed={!april} onClick={() => start('january')}>Jan to Dec</button><button aria-pressed={april} onClick={() => start('april')}>Apr to Mar</button></div>
          <Stepper label="year" back={step(-1)} next={step(1)} />
        </div>}>
        <YearThread view={data} />
      </PageHead>
      {count === 0 ? <Empty title={`Nothing recorded in ${data.label}`} /> : <>
        {!threaded && <p className="year-line">{rupees(total.in)} came in. {rupees(total.spend)} was spent, {rupees(total.loan)} went to loans and {rupees(total.invest)} was invested, {left < 0 ? <b>{rupees(-left)} more than came in</b> : <>leaving <b>{rupees(left)}</b></>}.</p>}
        <YearChart view={data} />
        <section className="block"><h2>Month by month, in rupees</h2>
          <div className="scroll"><table className="sheet year-table">
            <thead><tr><th>Item</th>{data.months.map((m) => <th key={m.month} className="right">{m.hasData ? <button className="link" onClick={() => go('month', { m: m.month })}>{monthName(m.month).slice(0, 3)}</button> : monthName(m.month).slice(0, 3)}</th>)}<th className="right">Year</th></tr></thead>
            <tbody>
              <tr className="strong"><th>Money in</th>{data.months.map((m) => <td key={m.month} className="right">{cell(m.in, m.hasData)}</td>)}<td className="right">{cell(total.in, true)}</td></tr>
              {data.categories.map((c) => {
                const max = Math.max(...c.months)
                return <tr key={c.name}><th>{c.name}</th>{c.months.map((v, i) => <td key={i} className="right heat" style={{ '--heat': max > 0 && v > 0 ? v / max : 0 } as React.CSSProperties}>{cell(v, data.months[i].hasData)}</td>)}<td className="right">{cell(c.total, true)}</td></tr>
              })}
              <tr><th>Loan repayments</th>{data.months.map((m) => <td key={m.month} className="right">{cell(m.loan, m.hasData)}</td>)}<td className="right">{cell(total.loan, true)}</td></tr>
              <tr><th>Invested</th>{data.months.map((m) => <td key={m.month} className="right">{cell(m.invest, m.hasData)}</td>)}<td className="right">{cell(total.invest, true)}</td></tr>
              <tr className="strong"><th>Left over</th>{data.months.map((m) => <td key={m.month} className="right">{cell(m.in - m.spend - m.loan - m.invest, m.hasData)}</td>)}<td className="right">{cell(left, true)}</td></tr>
            </tbody></table></div>
          <p className="hint">In each row, a stronger colour is a costlier month for that item.</p>
        </section>
      </>}
    </>
  )
}

function Loaded({ file }: { file: ImportedFile }) {
  const { setup, changed, say } = useLedger()
  const [sure, setSure] = useState(false)
  const entries = `${file.count.toLocaleString('en-IN')} ${file.count === 1 ? 'entry' : 'entries'}`
  return (
    <li><b>{file.name}</b><span>{entries}, added {day(file.addedOn, setup.today)}</span>
      {sure ? <button className="small danger" onClick={async () => { if (await attempt(() => api(`imports/${file.id}`, 'DELETE'), say)) { changed(); say('Statement removed') } }}>Yes, remove its {entries}</button>
        : <button className="link" onClick={() => setSure(true)}>Remove</button>}</li>
  )
}

export function SettingsPage({ theme, setTheme }: { theme: string; setTheme: (t: string) => void }) {
  const { setup, open, book, books } = useLedger()
  return (
    <>
      <PageHead title="Settings" />
      <section className="block paper"><header className="block-head"><h2>Categories and monthly limits</h2><button onClick={() => open(<EditCategory />)}>Add category</button></header>
        <div className="cat-groups">{Object.entries(KINDS).map(([kind, label]) => (
          <div key={kind}><h3>{label}</h3><ul className="simple">{setup.categories.filter((c) => c.kind === kind).map((c) => <li key={c.id}><button className="link" onClick={() => open(<EditCategory category={c} />)}>{c.name}</button>{c.monthlyLimit && <span>{rupees(c.monthlyLimit)} a month</span>}</li>)}</ul></div>
        ))}</div>
      </section>
      <section className="block paper"><header className="block-head"><h2>How {book.name} looks</h2><button onClick={() => open(<RenameBook />)}>Rename book</button></header>
        <LookChooser />
        <h3 className="gap">Light or dark, for every book</h3>
        <div className="switch" role="group" aria-label="Theme">{[['', 'Match computer'], ['light', 'Light'], ['dark', 'Dark']].map(([v, l]) => <button key={v} aria-pressed={theme === v} onClick={() => setTheme(v)}>{l}</button>)}</div>
      </section>
      <section className="block paper"><h2>Statements loaded</h2>
        {setup.imports.length === 0 ? <p className="hint">Each statement you add is listed here, so a wrong one can be taken out again.</p>
          : <ul className="simple files">{setup.imports.map((i) => <Loaded key={i.id} file={i} />)}</ul>}
      </section>
      <section className="block paper"><h2>Your data</h2>
        <p>Each book is one file on this computer. The file itself is not locked with a password, so keep disk encryption on. An export is not locked either.</p>
        <p className="row-actions"><a className="button" href={inBook('export')} download>Export everything</a><button onClick={() => open(<RestoreBackup />)}>Restore a backup</button><button className="danger" onClick={() => open(<DeleteEverything />)}>Delete everything</button>{books.length > 1 && <button className="danger" onClick={() => open(<DeleteBook />)}>Delete this book</button>}</p>
      </section>
    </>
  )
}
