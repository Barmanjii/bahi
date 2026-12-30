import { useState } from 'react'
import { daysBetween } from '../../shared/dates.ts'
import { aYear } from '../../shared/policies.ts'
import type { Policy } from '../../shared/types.ts'
import { useAct } from './dialogs.tsx'
import { api, day, rupees } from './lib.ts'
import { AccountSelect, AmountInput, Dialog, Empty, Field, Form, Money, PageHead, Problem, idIn, money, str, useLedger } from './ui.tsx'

const TYPES: Record<Policy['kind'], string> = { vehicle: 'Vehicle', health: 'Health', life: 'Life', other: 'Other' }
const EVERY: Record<Policy['every'], string> = { month: 'Every month', quarter: 'Every 3 months', half: 'Every 6 months', year: 'Every year', once: 'Only once' }

function PolicyCard({ policy: p }: { policy: Policy }) {
  const { setup, open } = useLedger()
  const act = useAct()
  const [sure, setSure] = useState(false)
  const ended = p.endsOn !== null && p.endsOn < setup.today, late = !ended && p.dueOn !== null && p.dueOn < setup.today
  const left = p.dueOn ? daysBetween(setup.today, p.dueOn) : 0
  const details = [['Insurer', p.insurer], ['Policy number', p.number], ['To claim, call', p.helpline], ['Cover ends', p.endsOn && day(p.endsOn, setup.today)]] as const
  return (
    <article className="loan policy">
      <header><h2>{p.name}</h2><span>{p.covers}</span></header>
      <p className="loan-left"><Money paise={p.premium} /> <span>{EVERY[p.every].toLowerCase()}</span></p>
      {ended ? <Problem text={`This cover ended on ${day(p.endsOn!, setup.today)}.`} />
        : late ? <Problem text={`The premium was due on ${day(p.dueOn!, setup.today)}. The cover may have stopped, so check with the insurer.`} />
          : <p>{p.dueOn ? <>Next due <b>{day(p.dueOn, setup.today)}</b>, {left === 0 ? 'today' : left === 1 ? 'tomorrow' : `in ${left} days`}</> : 'Nothing more to pay'}</p>}
      <dl className="facts">
        {p.cover !== null && <div><dt>Cover</dt><dd><Money paise={p.cover} /></dd></div>}
        {details.map(([label, value]) => value && <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      {p.note && <p className="policy-note">{p.note}</p>}
      <p className="row-actions">
        {!ended && p.dueOn && <button onClick={() => act(() => api(`policies/${p.id}/paid`, 'POST', { dueOn: p.dueOn }), 'Premium marked as paid')}>Mark paid</button>}
        <button onClick={() => open(<EditPolicy policy={p} />)}>Edit</button>
        {sure ? <button className="danger" onClick={() => act(() => api(`policies/${p.id}`, 'DELETE'), 'Policy deleted')}>Yes, delete this policy</button> : <button className="danger" onClick={() => setSure(true)}>Delete</button>}
      </p>
    </article>
  )
}

/** Vehicle, health, life and other policies, with what each one covers and when to pay. */
export function InsurancePage() {
  const { setup, open } = useLedger()
  const live = setup.policies.filter((p) => !p.endsOn || p.endsOn >= setup.today)
  const cover = (kind: Policy['kind']) => live.filter((p) => p.kind === kind).reduce((s, p) => s + (p.cover ?? 0), 0)
  const facts = (['health', 'life'] as const).filter(cover).map((kind): [string, string] => [`${TYPES[kind]} cover`, rupees(cover(kind))])
  return (
    <>
      <PageHead title="Insurance" tools={<button className="primary" onClick={() => open(<EditPolicy />)}>Add a policy</button>} label="Premiums in a year"
        figure={live.length ? Math.round(live.reduce((s, p) => s + aYear(p), 0)) : null} facts={facts} />
      {setup.policies.length === 0 && <Empty title="No policies added"><p>Add your vehicle, health and life policies. Each premium shows up on the Month page 31 days before it is due, and the claim number is here when you need it.</p></Empty>}
      {(Object.keys(TYPES) as Policy['kind'][]).map((kind) => {
        const rows = setup.policies.filter((p) => p.kind === kind)
        return rows.length > 0 && <section key={kind} className="block"><h2>{TYPES[kind]}</h2><div className="loans">{rows.map((p) => <PolicyCard key={p.id} policy={p} />)}</div></section>
      })}
    </>
  )
}

function EditPolicy({ policy: p }: { policy?: Policy }) {
  return (
    <Dialog title={p ? p.name : 'Add a policy'}>
      <Form action={p ? 'Save policy' : 'Add policy'} done={p ? 'Policy saved' : 'Policy added'} writes={(f) => ({ name: str(f, 'name') ?? '', amount: money(f, 'premium', 'The premium') ?? 0 })} save={(f) => api(p ? `policies/${p.id}` : 'policies', p ? 'PUT' : 'POST', {
        kind: str(f, 'kind'), name: str(f, 'name'), covers: str(f, 'covers'), insurer: str(f, 'insurer'), number: str(f, 'number'), helpline: str(f, 'helpline'), note: str(f, 'note'),
        cover: money(f, 'cover', 'The cover'), premium: money(f, 'premium', 'The premium'), every: str(f, 'every'), dueOn: str(f, 'due'), endsOn: str(f, 'ends'), accountId: idIn(f, 'account'),
      })}>
        <Field label="Type"><select name="kind" defaultValue={p?.kind ?? 'vehicle'}>{Object.entries(TYPES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="Who or what it covers"><input name="covers" defaultValue={p?.covers ?? ''} maxLength={100} autoComplete="off" /></Field>
        <Field label="Name" wide><input name="name" defaultValue={p?.name} required maxLength={60} autoComplete="off" /></Field>
        <Field label="Premium" hint="With tax"><AmountInput name="premium" value={p?.premium} required /></Field>
        <Field label="Paid"><select name="every" defaultValue={p?.every ?? 'year'}>{Object.entries(EVERY).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="Next premium or renewal"><input type="date" name="due" defaultValue={p?.dueOn ?? ''} /></Field>
        <Field label="Cover ends for good" hint="Blank if you renew it"><input type="date" name="ends" defaultValue={p?.endsOn ?? ''} /></Field>
        <Field label="Cover amount" hint="Sum insured or assured"><AmountInput name="cover" value={p?.cover} /></Field>
        <Field label="Paid from"><AccountSelect name="account" value={p?.accountId} blank="Not set" /></Field>
        <Field label="Insurer"><input name="insurer" defaultValue={p?.insurer ?? ''} maxLength={100} autoComplete="off" /></Field>
        <Field label="Policy number"><input name="number" defaultValue={p?.number ?? ''} maxLength={60} autoComplete="off" /></Field>
        <Field label="Number to call for a claim" wide><input name="helpline" defaultValue={p?.helpline ?? ''} maxLength={60} autoComplete="off" /></Field>
        <Field label="Good to know" hint="What it leaves out, waiting periods, the nominee" wide><input name="note" defaultValue={p?.note ?? ''} maxLength={500} autoComplete="off" /></Field>
      </Form>
    </Dialog>
  )
}
