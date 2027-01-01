import { useState } from 'react'
import { daysBetween } from '../../shared/dates.ts'
import { aYear, premiumsAhead } from '../../shared/policies.ts'
import { GROUPS } from '../../shared/repeating.ts'
import type { Policy, Whose } from '../../shared/types.ts'
import { useAct } from './dialogs.tsx'
import { Sticker } from './feed.tsx'
import { api, day, go, monthName, monthShort, rupees, short } from './lib.ts'
import type { Route } from './lib.ts'
import { AccountSelect, AmountInput, Choice, Dialog, Empty, Field, Form, Money, PageHead, Problem, idIn, money, str, useLedger } from './ui.tsx'

const TYPES: Record<Policy['kind'], string> = { health: 'Health', life: 'Life', vehicle: 'Vehicle', other: 'Other' }
const EMOJI: Record<Policy['kind'], string> = { health: '🩺', life: '❤️', vehicle: '🛵', other: '🛡️' }
export const EVERY: Record<Policy['every'], string> = { month: 'Every month', quarter: 'Every 3 months', half: 'Every 6 months', year: 'Every year', once: 'Only once' }
const WHOSE: Record<Whose, string> = { mine: 'Mine', family: 'Family', both: 'Both' }

function PolicyCard({ policy: p }: { policy: Policy }) {
  const { setup, open, say } = useLedger()
  const act = useAct()
  const [sure, setSure] = useState(false)
  const ended = p.endsOn !== null && p.endsOn < setup.today, late = !ended && p.dueOn !== null && p.dueOn < setup.today
  const left = p.dueOn ? daysBetween(setup.today, p.dueOn) : 0
  const details = [['Insurer', p.insurer], ['Nominee', p.nominee], ['Cover ends', p.endsOn && day(p.endsOn, setup.today)]] as const
  return (
    <article className="loan policy">
      <header><Sticker emoji={EMOJI[p.kind]} /><div><h2>{p.name}</h2>{p.covers && <p>{p.covers}</p>}</div><span className="tag">{p.whose === 'both' ? 'Mine and family' : WHOSE[p.whose]}</span></header>
      <p className="loan-left">{p.cover !== null ? <><Money paise={p.cover} /> <span>cover</span></> : <span>Cover not added</span>}</p>
      <p><b><Money paise={p.premium} /></b> {EVERY[p.every].toLowerCase()}</p>
      {ended ? <Problem text={`This cover ended on ${day(p.endsOn!, setup.today)}.`} />
        : late ? <Problem text={`The premium was due on ${day(p.dueOn!, setup.today)}. The cover may have stopped, so check with the insurer.`} />
          : <p>{p.dueOn ? <>Next due <b>{day(p.dueOn, setup.today)}</b>, {left === 0 ? 'today' : left === 1 ? 'tomorrow' : `in ${left} days`}</> : 'Nothing more to pay'}</p>}
      {(p.helpline || p.number) && (
        <div className="claim"><h3>If you need to claim</h3>
          {p.helpline && <p>Call <a href={`tel:${p.helpline.replace(/[^\d+]/g, '')}`}>{p.helpline}</a></p>}
          {p.number && <p>Policy number <b>{p.number}</b> <button className="link" onClick={() => navigator.clipboard.writeText(p.number!).then(() => say('Policy number copied'), () => say('It could not be copied here'))}>Copy</button></p>}
        </div>
      )}
      <dl className="facts">{details.map(([label, value]) => value && <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      {p.note && <p className="policy-note">{p.note}</p>}
      <p className="row-actions">
        {!ended && p.dueOn && <button onClick={() => act(() => api(`policies/${p.id}/paid`, 'POST', { dueOn: p.dueOn }), 'Premium marked as paid')}>Mark paid</button>}
        <button onClick={() => open(<EditPolicy policy={p} />)}>Edit</button>
        {sure ? <button className="danger" onClick={() => act(() => api(`policies/${p.id}`, 'DELETE'), 'Policy deleted')}>Yes, delete this policy</button> : <button className="danger" onClick={() => setSure(true)}>Delete</button>}
      </p>
    </article>
  )
}

/** When premiums fall due over the next year, so the money can be kept ready. */
function PremiumMonths({ policies }: { policies: Policy[] }) {
  const { setup } = useLedger()
  const months = premiumsAhead(policies, setup.today), top = Math.max(...months.map((m) => m.total))
  if (!top) return null
  const due = months.filter((m) => m.total)
  return (
    <section className="paper premiums">
      <h2>Premiums ahead</h2>
      <div className="bill-bars" role="img" aria-label={due.map((m) => `${monthName(m.month)} ${m.month.slice(0, 4)}: ${rupees(m.total)}`).join(', ')}>
        {months.map((m) => <div key={m.month}><span>{m.total > 0 && <><small>{m.total < 1e7 ? `${Math.round(m.total / 1e4) / 10}K` : short(m.total)}</small><i style={{ height: `${(m.total / top) * 80}%` }} /></>}</span>{monthShort(m.month)}</div>)}
      </div>
    </section>
  )
}

/** Every policy, for me, my family or both: what is covered, when to pay and how to claim. */
export function InsurancePage({ route }: { route: Route }) {
  const { setup, open } = useLedger()
  const asked = route.params.get('for'), who = asked === 'mine' || asked === 'family' ? asked : 'all'
  const shown = setup.policies.filter((p) => who === 'all' || p.whose === who || p.whose === 'both')
  const live = shown.filter((p) => !p.endsOn || p.endsOn >= setup.today)
  const add = () => open(<EditPolicy whose={who === 'family' ? 'family' : 'mine'} />)
  return (
    <>
      <PageHead title="Insurance" label="Premiums in a year" figure={live.length ? Math.round(live.reduce((s, p) => s + aYear(p), 0)) : null}
        tools={<div className="head-tools">
          {setup.policies.length > 0 && <div className="switch" role="group" aria-label="Whose">{(['all', 'mine', 'family'] as const).map((w) => <button key={w} aria-pressed={who === w} onClick={() => go('insurance', { for: w === 'all' ? null : w })}>{w === 'all' ? 'All' : WHOSE[w]}</button>)}</div>}
          <button className="primary" onClick={add}>Add a policy</button>
        </div>} />
      {setup.policies.length === 0 ? <Empty title="No policies added"><p>Add your vehicle, health and life policies, and your family's. Each premium shows up on the Month page 31 days before it is due, and the claim number is here when you need it.</p></Empty> : <>
        <div className="covers">
          <section className="paper"><h2>Covered for</h2><ul>{(['health', 'life', 'vehicle'] as const).map((kind) => {
            const mine = live.filter((p) => p.kind === kind), cover = mine.reduce((s, p) => s + (p.cover ?? 0), 0)
            return <li key={kind}><Sticker emoji={EMOJI[kind]} /><div><h3>{TYPES[kind]}</h3>{cover ? <strong><Money paise={cover} /></strong> : <strong className="none">{mine.length ? 'Cover not added' : 'No policy here'}</strong>}</div></li>
          })}</ul></section>
          <PremiumMonths policies={live} />
        </div>
        {(Object.keys(TYPES) as Policy['kind'][]).map((kind) => {
          const rows = shown.filter((p) => p.kind === kind)
          return rows.length > 0 && <section key={kind} className="block"><h2>{TYPES[kind]}</h2><div className="loans">{rows.map((p) => <PolicyCard key={p.id} policy={p} />)}</div></section>
        })}
      </>}
    </>
  )
}

function EditPolicy({ policy: p, whose = 'mine' }: { policy?: Policy; whose?: Whose }) {
  const { close } = useLedger(), act = useAct()
  const [into, setInto] = useState('')
  const [who, setWho] = useState<Whose>(p?.whose ?? whose)
  return (
    <Dialog title={p ? p.name : 'Add a policy'}>
      <Form action={p ? 'Save policy' : 'Add policy'} done={p ? 'Policy saved' : 'Policy added'} writes={(f) => ({ name: str(f, 'name') ?? '', amount: money(f, 'premium', 'The premium') ?? 0, emoji: EMOJI[str(f, 'kind') as Policy['kind']] })} save={(f) => api(p ? `policies/${p.id}` : 'policies', p ? 'PUT' : 'POST', {
        kind: str(f, 'kind'), name: str(f, 'name'), covers: str(f, 'covers'), insurer: str(f, 'insurer'), number: str(f, 'number'), helpline: str(f, 'helpline'), note: str(f, 'note'),
        cover: money(f, 'cover', 'The cover'), premium: money(f, 'premium', 'The premium'), every: str(f, 'every'), dueOn: str(f, 'due'), endsOn: str(f, 'ends'), accountId: idIn(f, 'account'), whose: who, nominee: str(f, 'nominee'),
      })}>
        <Choice label="Whose" options={WHOSE} value={who} pick={setWho} />
        <Field label="Type"><select name="kind" defaultValue={p?.kind ?? 'health'}>{Object.entries(TYPES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="Who or what it covers"><input name="covers" defaultValue={p?.covers ?? ''} maxLength={100} autoComplete="off" /></Field>
        <Field label="Name" wide><input name="name" defaultValue={p?.name} required maxLength={60} autoComplete="off" /></Field>
        <Field label="Premium" hint="With tax"><AmountInput name="premium" value={p?.premium} required /></Field>
        <Field label="Paid"><select name="every" defaultValue={p?.every ?? 'year'}>{Object.entries(EVERY).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="Next premium or renewal"><input type="date" name="due" defaultValue={p?.dueOn ?? ''} /></Field>
        <Field label="Cover ends for good" hint="Blank if you renew it"><input type="date" name="ends" defaultValue={p?.endsOn ?? ''} /></Field>
        <Field label="Cover amount" hint="Sum insured or assured"><AmountInput name="cover" value={p?.cover} /></Field>
        <Field label="Paid from"><AccountSelect name="account" value={p?.accountId} blank="Not set" /></Field>
        <h3 className="wide form-part">For the day you need it</h3>
        <Field label="Insurer"><input name="insurer" defaultValue={p?.insurer ?? ''} maxLength={100} autoComplete="off" /></Field>
        <Field label="Policy number"><input name="number" defaultValue={p?.number ?? ''} maxLength={60} autoComplete="off" /></Field>
        <Field label="Number to call for a claim"><input name="helpline" defaultValue={p?.helpline ?? ''} maxLength={60} autoComplete="off" /></Field>
        <Field label="Nominee"><input name="nominee" defaultValue={p?.nominee ?? ''} maxLength={100} autoComplete="off" /></Field>
        <Field label="Good to know" hint="What it leaves out, waiting periods" wide><textarea name="note" rows={3} defaultValue={p?.note ?? ''} maxLength={500} /></Field>
      </Form>
      {p && (
        <div className="merge">
          <label htmlFor="move">Not insurance? Move it to your repeating charges</label>
          <select id="move" value={into} onChange={(e) => setInto(e.target.value)}><option value="">Choose what it is</option>{Object.entries(GROUPS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          <button disabled={!into} onClick={async () => { if (await act(() => api(`policies/${p.id}/move`, 'POST', { group: into }), `${p.name} moved`)) close() }}>Move</button>
        </div>
      )}
    </Dialog>
  )
}
