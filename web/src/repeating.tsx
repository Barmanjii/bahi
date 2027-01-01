import { useState } from 'react'
import { iconFor } from '../../shared/icons.ts'
import { aMonth, notPlanned } from '../../shared/repeating.ts'
import { MONTHS } from '../../shared/policies.ts'
import type { AppRow, DueGroup, Planned } from '../../shared/types.ts'
import { useAct } from './dialogs.tsx'
import { Sticker } from './feed.tsx'
import { builtIn, groupIcon, GroupPicker, RenameGroup } from './groups.tsx'
import { Icon } from './icons.tsx'
import { api, day, go, rupees, useData } from './lib.ts'
import { EditPlanned } from './planned.tsx'
import { EVERY } from './policies.tsx'
import { Dialog, Empty, Money, PageHead, Problem, useLedger, useThreadStyle } from './ui.tsx'

const ABOUT: Partial<Record<DueGroup, string>> = {
  subscription: 'Apps and memberships. The first place to look when you want to spend less.',
  bill: 'Rent, phone, power and other things you live by.',
  sip: 'Money you are putting away. It is still yours.',
}
const each = { week: 'a week', month: 'a month', year: 'a year' }
/** What planned payments come to in a month. One that is paid only once is not a monthly cost. */
const monthly = (rows: Planned[]) => rows.reduce((s, p) => s + (MONTHS[p.every] ? p.amount / MONTHS[p.every] : 0), 0)
const moved = (r: AppRow) => Math.abs(r.change) >= r.usual * 0.05

function useSticker() {
  const { setup } = useLedger()
  return (r: AppRow) => {
    const c = setup.categories.find((x) => x.id === r.categoryId)
    return <Sticker icon={iconFor(r.merchant, c, -1)} />
  }
}

/** What one repeating charge costs, and which group it belongs to. */
function OneCharge({ row: r }: { row: AppRow }) {
  const { setup, close } = useLedger()
  const act = useAct(), sticker = useSticker()
  const [group, setGroup] = useState(r.label)
  const facts: [string, string][] = [
    ['Charged to', setup.accounts.find((a) => a.id === r.accountId)?.name ?? ''], ['Last charged', day(r.last, setup.today)],
    [r.active ? 'Next around' : 'Stopped', r.active ? day(r.next, setup.today) : 'No charge when one was due'], ['Paid in the last year', rupees(r.paidThisYear)],
  ]
  return (
    <Dialog title={r.merchant}>
      <div className="charge">{sticker(r)}<p><strong><Money paise={r.usual} /></strong> {each[r.every]}</p></div>
      {moved(r) && <p className={r.change > 0 ? 'moved-up' : 'moved-down'}>{r.change > 0 ? 'Went up' : 'Went down'} by {rupees(Math.abs(r.change))} on {day(r.last, setup.today)}</p>}
      <dl className="facts">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      <div className="merge">
        <label htmlFor="group">Group</label>
        <GroupPicker id="group" value={group} pick={setGroup} />
        <button disabled={!group.trim() || group === r.label} onClick={async () => { if (await act(() => api('repeating', 'PUT', { merchant: r.merchant, group }), `Moved to ${group}`)) close() }}>Move</button>
      </div>
      <footer><button type="button" onClick={() => { close(); go('transactions', { account: r.accountId, q: r.merchant }) }}>See its entries</button></footer>
    </Dialog>
  )
}

/** Everything that charges again and again, in groups that a person can name. */
export function RepeatingPage() {
  const { setup, version, open } = useLedger()
  const threaded = useThreadStyle(), sticker = useSticker()
  const { data, error } = useData<AppRow[]>('apps', version)
  if (error) return <Problem text={error} />
  if (!data) return null
  const plans = setup.planned.filter((p) => p.dueOn)
  const active = notPlanned(data.filter((a) => a.active), plans), stopped = data.filter((a) => !a.active)
  const groups = setup.groups.map((label) => ({ label, rows: active.filter((r) => r.label === label).sort((a, b) => aMonth([b]) - aMonth([a])), plans: plans.filter((p) => p.label === label) }))
    .map((g) => ({ ...g, month: aMonth(g.rows) + monthly(g.plans) })).filter((g) => g.rows.length || g.plans.length)
  // Money put away is not spent, whatever its group is called.
  const spent = Math.round(aMonth(active.filter((r) => r.group !== 'sip')) + monthly(plans.filter((p) => p.group !== 'sip')))
  return (
    <>
      <PageHead title="Repeating charges" tools={<div className="head-tools">{!threaded && groups.length > 0 && <p className="head-note">About <b>{rupees(spent)}</b> a month, without SIPs</p>}<button className="primary" onClick={() => open(<EditPlanned />)}>Add a payment</button></div>}
        label="Leaves every month, without SIPs" figure={groups.length ? spent : null} facts={groups.map((g) => [g.label, rupees(Math.round(g.month))])} />
      {data.length === 0 && !groups.length && <Empty title="No repeating charges found yet"><p>Add your rent and SIPs here. Three monthly payments to the same app, at about the same price, are enough to show up here.</p></Empty>}
      <div className="app-map">
        {groups.map(({ label, rows, plans: own, month }) => (
          <section key={label} className="app-group">
            <h2><span><Icon name={groupIcon(setup, label)} /> {label}</span><small>{rupees(Math.round(month * 12))} a year</small></h2>
            {ABOUT[builtIn(setup, label)!] && <p className="hint">{ABOUT[builtIn(setup, label)!]}</p>}
            <ul>{own.map((p) => (
              <li key={`planned${p.id}`}><button className="app" onClick={() => open(<EditPlanned plan={p} />)}>
                <Sticker icon={iconFor(p.name, { name: label, kind: p.group === 'sip' ? 'invest' : null }, -1)} />
                <span className="app-name">{p.name}<small>Next on {[day(p.dueOn!, setup.today), setup.accounts.find((a) => a.id === p.accountId)?.name].filter(Boolean).join(', ')}</small></span>
                <span className="app-cost"><Money paise={p.amount} /><small>{EVERY[p.every].toLowerCase()}</small></span>
              </button></li>
            ))}{rows.map((r) => (
              <li key={`${r.accountId}${r.merchant}`}><button className="app" onClick={() => open(<OneCharge row={r} />)}>
                {sticker(r)}
                <span className="app-name">{r.merchant}<small>{r.next < setup.today ? 'Was expected' : 'Next'} around {day(r.next, setup.today)}, {setup.accounts.find((a) => a.id === r.accountId)?.name}</small></span>
                <span className="app-cost"><Money paise={r.usual} /><small>{each[r.every]}</small></span>
                {moved(r) && <span className={r.change > 0 ? 'moved-up' : 'moved-down'}>{r.change > 0 ? 'Went up' : 'Went down'} by {rupees(Math.abs(r.change))}</span>}
              </button></li>
            ))}</ul>
            <p className="group-tools"><button className="link" onClick={() => open(<EditPlanned into={label} />)}>Add to this group</button><button className="link" onClick={() => open(<RenameGroup label={label} />)}>Rename</button></p>
          </section>
        ))}
      </div>
      {stopped.length > 0 && (
        <details className="block"><summary>Stopped charging ({stopped.length})</summary>
          <div className="scroll"><table className="sheet"><tbody>{stopped.map((r) => <tr key={`${r.accountId}${r.merchant}`}><td>{r.merchant}</td><td>{setup.accounts.find((a) => a.id === r.accountId)?.name}</td><td className="right"><Money paise={r.usual} /> {each[r.every]}</td><td className="right">Last on {day(r.last, setup.today)}</td></tr>)}</tbody></table></div>
        </details>
      )}
      <p className="hint block">The rest is worked out from payments already made, so a new autopay shows up after it has charged a few times. Open a charge to move it to another group.</p>
    </>
  )
}
