import { useState } from 'react'
import { addDays, daysBetween } from '../../shared/dates.ts'
import type { Due, DueGroup } from '../../shared/types.ts'
import { Mark } from './icons.tsx'
import { useAct } from './dialogs.tsx'
import { Sticker } from './feed.tsx'
import { groupIcon, RenameGroup } from './groups.tsx'
import { api, day, monthName, rupees } from './lib.ts'
import { EditPlanned } from './planned.tsx'
import { Choice, Money, useLedger } from './ui.tsx'

const ONE: Record<DueGroup, string> = { card: 'Card bill', loan: 'EMI', sip: 'SIP', bill: 'Bill', subscription: 'Subscription', policy: 'Insurance' }
const VIEWS = { type: 'By type', date: 'By date' }
const sum = (ds: Due[]) => ds.reduce((s, d) => s + d.amount, 0)

function whenDue(d: Due, today: string) {
  const n = daysBetween(today, d.date)
  return n < 0 ? `${-n} ${n === -1 ? 'day' : 'days'} late` : n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : n < 7 ? `In ${n} days` : day(d.date, today)
}

/** The next payments, in the free part of the side menu on a laptop. As many as there is room for. */
export function ComingUp() {
  const { setup } = useLedger(), next = setup.dues.filter((d) => !d.onCard).slice(0, 8)
  return next.length > 0 && (
    <a className="coming-up" href="#/month"><b>Coming up</b>
      {next.map((d) => <span key={`${d.kind}${d.id}${d.name}${d.accountId}`}><span className="name">{d.name}</span><Money paise={d.amount} /><small>{whenDue(d, setup.today)}</small></span>)}
    </a>
  )
}

/** What is left to pay this month, as one total for each type that opens to show its parts, or all of it by date. Next month waits in a closed list. */
export function DueList({ dues }: { dues: Due[] }) {
  const { setup, open } = useLedger()
  const act = useAct()
  const [view, setView] = useState<keyof typeof VIEWS>(() => (localStorage.getItem('dues') === 'date' ? 'date' : 'type'))
  const account = (d: Due) => setup.accounts.find((a) => a.id === d.accountId)?.name
  const when = (d: Due) => whenDue(d, setup.today)
  const month = setup.today.slice(0, 7), fromBank = dues.filter((d) => !d.onCard), onCard = dues.filter((d) => d.onCard)
  const now = fromBank.filter((d) => d.date.slice(0, 7) <= month), later = fromBank.filter((d) => !now.includes(d))
  const about = (d: Due, grouped: boolean) => [
    d.kind === 'policy' && d.date < setup.today ? 'The cover may have stopped' : !grouped && ONE[d.group],
    d.kind !== 'bill' && account(d) && `${grouped ? (d.onCard ? 'On' : 'From') : d.onCard ? 'on' : 'from'} ${account(d)}`,
  ].filter(Boolean).join(grouped ? ', ' : ' ')
  const list = (rows: Due[], grouped = false) => (
    <ol>
      {rows.map((d) => (
        <li key={`${d.kind}${d.id}${d.name}${d.accountId}`} className={d.date < setup.today ? 'late' : ''}>
          <span className="when">{when(d)}</span>
          <span className="what">{d.kind === 'bill' ? <a href={`#/card?id=${d.accountId}&bill=${d.id}`}>{d.name}</a> : d.kind === 'planned' ? <button className="link" onClick={() => open(<EditPlanned plan={setup.planned.find((p) => p.id === d.id)} />)}>{d.name}</button> : d.name}<small>{about(d, grouped)}</small></span>
          <span className="how-much"><Money paise={d.amount} />
            {d.kind === 'bill' && <button className="small" onClick={() => act(() => api(`bills/${d.id}`, 'PATCH', { paid: true }), 'Bill marked as paid')}><Mark name="tick" />Mark paid</button>}
            {d.kind === 'policy' && <button className="small" onClick={() => act(() => api(`policies/${d.id}/paid`, 'POST', { dueOn: d.date }), 'Premium marked as paid')}><Mark name="tick" />Mark paid</button>}
            {d.kind === 'planned' && <button className="small" onClick={() => act(() => api(`planned/${d.id}/paid`, 'POST', { dueOn: d.date }), `${d.name} marked as paid`)}><Mark name="tick" />Mark paid</button>}
          </span>
        </li>
      ))}
    </ol>
  )
  const groups = [...new Set(now.map((d) => d.label))].map((label) => ({ label, rows: now.filter((d) => d.label === label) })).sort((a, b) => sum(b.rows) - sum(a.rows))
  return (
    <aside className="dues">
      <h2>Still to pay in {monthName(month)}</h2>
      {now.length > 0 ? <p className="dues-total"><Money paise={sum(now)} /></p> : <p className="hint">{dues.length ? `Nothing more is due in ${monthName(month)}.` : 'Nothing due. Add card bills, loans, rent and SIPs to see them here before they are late.'}</p>}
      {now.length > 1 && <Choice label="Show what is due" options={VIEWS} value={view} pick={(v) => { localStorage.setItem('dues', v); setView(v) }} />}
      {view === 'date' ? list(now) : groups.map(({ label, rows }) => {
        const late = rows.filter((d) => d.date < setup.today).length
        return (
          <details key={label} className="due-group">
            <summary>
              <Sticker icon={groupIcon(setup, label)} />
              <span className="what">{label}<small>{rows.length === 1 ? rows[0].name : `${rows.length} payments`}, <span className={late ? 'late' : undefined}>{late ? `${late} late` : `${rows.length > 1 ? 'next ' : ''}${when(rows[0]).replace(/^(In|To)/, (c) => c.toLowerCase())}`}</span></small></span>
              <Money paise={sum(rows)} />
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
              <span className="bar"><i style={{ width: `${(sum(rows) / sum(now)) * 100}%` }} /></span>
            </summary>
            {list(rows, true)}
            <p className="group-tools">{setup.groups.includes(label) && <button className="link" onClick={() => open(<EditPlanned into={label} />)}>Add to this group</button>}<button className="link" onClick={() => open(<RenameGroup label={label} />)}>Rename</button></p>
          </details>
        )
      })}
      <p><button className="link" onClick={() => open(<EditPlanned />)}>Add rent, a SIP or a bill</button></p>
      {later.length > 0 && <details>
        <summary>{rupees(sum(later))} more due by {day(addDays(setup.today, 31), setup.today)}</summary>
        {list(later)}
      </details>}
      {onCard.length > 0 && <details>
        <summary>{rupees(sum(onCard))} more will go on your cards</summary>
        <p className="hint">You pay these later, as part of the card bill.</p>
        {list(onCard)}
      </details>}
    </aside>
  )
}
