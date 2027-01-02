import { useState } from 'react'
import type { Account, Bill, BilledView, CardFacts } from '../../shared/types.ts'
import { Mark } from './icons.tsx'
import { AddBill, Drawn, EditAccount, EditEntry, useAct } from './dialogs.tsx'
import { api, day, go, monthName, monthShort, rupees, useData } from './lib.ts'
import type { Route } from './lib.ts'
import { AmountInput, Choice, Dialog, Empty, Field, Form, Money, PageHead, money, str, useLedger, useThreadStyle } from './ui.tsx'

const skipped = (c: CardFacts) => c.waiver !== null && c.spent >= c.waiver
const known = (c: CardFacts) => c.fee > 0 || c.back !== null
const gained = (c: CardFacts) => Math.round((c.spent * (c.back ?? 0)) / 100)

/** What a card gives and takes: the fee, how close spending is to skipping it, and its good and bad points. */
export function CardWorth({ facts: c }: { facts: CardFacts }) {
  const { setup, open } = useLedger()
  const act = useAct()
  const until = day(c.to, setup.today)
  return (
    <section className="worth">
      {c.fee > 0 && <p>{rupees(c.fee)} yearly fee{c.waiver === null ? `, next after ${until}` : skipped(c) ? <>. <b>You have spent enough to skip the next one.</b></> : <>. Spend <b>{rupees(c.waiver - c.spent)} more</b> by {until} to skip it.</>}</p>}
      {c.fee > 0 && c.waiver !== null && !skipped(c) && <div className="bar"><i style={{ width: `${Math.max(0, (c.spent / c.waiver) * 100)}%` }} /></div>}
      {c.back !== null && <p>About <b>{rupees(gained(c))}</b> back at {c.back}%, on {rupees(c.spent)} spent since {day(c.from, setup.today)}.</p>}
      {c.points.length > 0 && <ul>{(['good', 'bad'] as const).flatMap((side) => c.points.filter((p) => p.side === side)).map((p) => (
        <li key={p.id} className={p.side}>
          <span className="sign" role="img" aria-label={p.side === 'good' ? 'Good' : 'Bad'}>{p.side === 'good' ? '+' : '−'}</span>
          <span className="point">{p.text}{p.perYear !== null && <small>{p.used} of {p.perYear} used this card year</small>}</span>
          <span className="point-actions">
          {p.perYear !== null && p.used < p.perYear && <button className="link" aria-label={`Use one: ${p.text}`} onClick={() => act(() => api(`card_points/${p.id}/uses`, 'POST', {}), 'One marked as used')}>Use one</button>}
          {p.used > 0 && <button className="link" aria-label={`Undo a use: ${p.text}`} onClick={() => act(() => api(`card_points/${p.id}/uses`, 'DELETE'), 'Last use taken back')}>Undo</button>}
          <button className="link" aria-label={`Remove: ${p.text}`} onClick={() => act(() => api(`card_points/${p.id}`, 'DELETE'), 'Point removed')}>Remove</button>
          </span>
        </li>
      ))}</ul>}
      <button className="link" onClick={() => open(<AddPoint accountId={c.accountId} />)}>Add a good or bad point</button>
    </section>
  )
}

/** The cards side by side, so the one that costs more than it gives stands out. */
export function CardCompare() {
  const { setup } = useLedger()
  const rows = setup.cards.filter(known)
  if (rows.length < 2) return null
  return (
    <section className="block"><h2>Which card is worth keeping</h2>
      <div className="scroll"><table className="sheet compare"><thead><tr><th>Card</th><th className="right">Ahead or behind</th><th className="right">Spent this card year</th><th className="right">Came back</th><th className="right">Next fee</th></tr></thead>
        <tbody>{rows.map((c) => {
          const fee = skipped(c) ? 0 : c.fee, net = gained(c) - fee
          return <tr key={c.accountId}><td><strong>{setup.accounts.find((a) => a.id === c.accountId)?.name}</strong></td><td className="right" data-head="Ahead or behind">{c.back === null ? '' : <span>{net < 0 ? 'Behind by ' : 'Ahead by '}<Money paise={Math.abs(net)} /></span>}</td><td className="right" data-head="Spent this card year"><Money paise={c.spent} /></td>
            <td className="right" data-head="Came back">{c.back === null ? 'Not set' : <Money paise={gained(c)} />}</td><td className="right" data-head="Next fee">{fee ? <Money paise={fee} /> : c.fee ? 'Skipped' : 'None'}</td>
            </tr>
        })}</tbody></table></div>
      <p className="hint">Counts only the percent back you entered. Lounge visits, offers and points that expire are not given a price.</p>
    </section>
  )
}

export function EditTerms({ facts, name }: { facts: CardFacts; name: string }) {
  return (
    <Dialog title={`${name}: fee and rewards`}>
      <Form action="Save" done="Fee and rewards saved" save={(f) => api(`accounts/${facts.accountId}/terms`, 'PUT', { fee: money(f, 'fee', 'The fee') || null, feeOn: str(f, 'on'), waiver: money(f, 'waiver', 'The spending'), back: str(f, 'back') })}>
        <Field label="Yearly fee" hint="With tax. Blank if it is free"><AmountInput name="fee" value={facts.fee || null} /></Field>
        <Field label="Any date it was charged" hint="Starts the card year"><input type="date" name="on" defaultValue={facts.feeOn ?? ''} /></Field>
        <Field label="Yearly spending that skips it" hint="Blank if it cannot be skipped"><AmountInput name="waiver" value={facts.waiver} /></Field>
        <Field label="Percent you get back" hint="Your usual rate, as cash or points"><input name="back" type="number" step="0.01" min="0" max="100" defaultValue={facts.back ?? ''} /></Field>
      </Form>
    </Dialog>
  )
}

function AddPoint({ accountId }: { accountId: number }) {
  const [side, setSide] = useState<'good' | 'bad'>('good')
  return (
    <Dialog title="Add a good or bad point">
      <Form action="Add point" done="Point added" writes={(f) => ({ name: str(f, 'text') ?? '' })} save={(f) => api(`accounts/${accountId}/points`, 'POST', { side, text: str(f, 'text'), perYear: side === 'good' && f.get('times') ? Number(f.get('times')) : null })}>
        <Choice label="Kind" options={{ good: 'Good', bad: 'Bad' }} value={side} pick={setSide} />
        <Field label="What it is" wide><input name="text" required maxLength={120} autoComplete="off" data-first /></Field>
        {side === 'good' && <Field label="Times a year" hint="Only if it runs out, such as lounge visits"><input name="times" type="number" min="1" max="999" /></Field>}
      </Form>
    </Dialog>
  )
}

const waiting = (bills: Bill[], id: number) => bills.filter((b) => b.accountId === id && !b.paidOn).reduce((s, b) => s + b.total - b.paid, 0)
const share = (a: Account, bills: Bill[]) => (a.creditLimit && a.sinceBill !== null ? Math.max(0, Math.round(((waiting(bills, a.id) + a.sinceBill) / a.creditLimit) * 100)) : null)

/** How much of a card's limit is taken, or what to add to find out. */
export function limitUsed(a: Account, bills: Bill[]): string {
  const part = share(a, bills)
  return part !== null ? `${part}% of ${rupees(a.creditLimit!)}` : a.creditLimit ? 'Add a bill to see' : 'Add the limit to see'
}

/** The month a bill is known by. */
const billMonth = (b: Bill) => (b.statementDate ?? b.dueDate).slice(0, 7)

/** The last twelve bills as bars, and what is not billed yet. Pressing one opens it below. */
function BillBars({ account: a, bills, chosen }: { account: Account; bills: Bill[]; chosen: Bill | undefined }) {
  const { setup } = useLedger()
  const shown = bills.slice(0, 12).reverse(), top = Math.max(1, a.sinceBill ?? 0, ...shown.map((b) => b.total))
  const bar = (key: string, bill: number | null, value: number, label: string, about: string, className = '') => (
    <button key={key} className={className} aria-pressed={bill === (chosen?.id ?? null)} aria-label={`${about}, ${rupees(value)}`} title={rupees(value)} onClick={() => go('card', { id: a.id, bill: bill ?? 'next' })}>
      <span><i style={{ height: `${Math.max(2, (Math.max(0, value) / top) * 100)}%` }} /></span>{label}
    </button>
  )
  return (
    <div className="bill-bars" role="group" aria-label="Bills">
      {shown.map((b) => bar(String(b.id), b.id, b.total, monthShort(billMonth(b)), `${monthName(billMonth(b))} ${billMonth(b).slice(0, 4)} bill${b.paidOn ? '' : b.dueDate < setup.today ? ', late' : ', to pay'}`, b.paidOn ? '' : 'unpaid'))}
      {a.sinceBill !== null && bar('next', null, a.sinceBill, 'Next', 'Not billed yet', 'next')}
    </div>
  )
}

/** One bill: whether it is paid, what it was spent on, and every entry behind it. */
function BillDetail({ account: a, bill: b }: { account: Account; bill?: Bill }) {
  const { setup, version, open } = useLedger()
  const act = useAct()
  const [sure, setSure] = useState(false)
  const { data } = useData<BilledView | null>(`accounts/${a.id}/billed${b ? `?bill=${b.id}` : ''}`, version)
  const on = (date: string) => day(date, setup.today)
  const late = b && (b.paidOn ?? setup.today) > b.dueDate
  const top = data?.categories[0]?.total ?? 0, gap = b && data ? b.total - data.total : 0
  return (
    <section className="paper bill" aria-label="Bill">
      <header>
        <h2>{b ? `${monthName(billMonth(b))} ${billMonth(b).slice(0, 4)} bill` : 'Not billed yet'}</h2>
        <strong><Money paise={b ? b.total : a.sinceBill ?? 0} exact /></strong>
      </header>
      {b && <p className={late ? 'late-bill' : ''}>{b.paidOn ? `Paid on ${on(b.paidOn)}${late ? `, late. It was due ${on(b.dueDate)}` : ''}.`
        : <>{late ? 'Was due' : 'Pay by'} <b>{on(b.dueDate)}</b>{b.paid > 0 ? `. ${rupees(b.paid)} is paid, ${rupees(b.total - b.paid)} is left.` : b.minimum ? `. The minimum is ${rupees(b.minimum)}, and the rest would be charged interest.` : '.'}</>}</p>}
      {b && <p className="row-actions">
        {!b.paidOn && <button className="primary" onClick={() => act(() => api(`bills/${b.id}`, 'PATCH', { paid: true }), 'Bill marked as paid')}><Mark name="tick" />Mark paid</button>}
        {b.marked && <button onClick={() => act(() => api(`bills/${b.id}`, 'PATCH', { paid: false }), 'Bill marked as not paid')}>Not paid</button>}
        {sure ? <button className="danger" onClick={() => act(() => api(`bills/${b.id}`, 'DELETE'), 'Bill removed')}>Yes, remove this bill</button> : <button className="danger" onClick={() => setSure(true)}><Mark name="remove" />Remove</button>}
      </p>}
      {data === null ? b && !b.statementDate && <p className="hint">Add bills with their statement date to see what they were spent on.</p>
        : data.rows.length === 0 ? <p className="hint">No entries from {on(data.from)} to {on(data.to)}. Add this card's statement to see what it was spent on.</p> : <>
          <h3>Spent on, {on(data.from)} to {on(data.to)}</h3>
          <ul className="spent-on">{data.categories.map((c) => <li key={c.name}><span>{c.name}</span><Money paise={c.total} /><div className="bar"><i style={{ width: `${top > 0 ? Math.max(0, (c.total / top) * 100) : 0}%` }} /></div></li>)}</ul>
          {gap !== 0 && <p className="hint">{gap > 0 ? `${rupees(gap)} of this bill is not in your entries, such as fees or a missing purchase.` : `Your entries come to ${rupees(-gap)} more than this bill.`}</p>}
          <details><summary>{data.rows.length === 1 ? 'The 1 entry' : `All ${data.rows.length} entries`}</summary>
            <ul className="bill-rows">{data.rows.map((t) => <li key={t.id}><small>{on(t.date)}</small><button className="bare" onClick={() => open(<EditEntry entry={t} />)}>{t.merchant}</button><Money paise={-t.amount} /></li>)}</ul>
          </details>
        </>}
    </section>
  )
}

/** One card on its own page: its bills, what each was spent on, and what the card gives. */
export function CardPage({ route }: { route: Route }) {
  const { setup, open } = useLedger()
  const threaded = useThreadStyle()
  const a = setup.accounts.find((x) => x.id === Number(route.params.get('id')) && x.kind === 'card')
  if (!a) return <><PageHead title="Card" /><Empty title="This card is not here"><p><a href="#/accounts">See cards and accounts</a></p></Empty></>
  const bills = setup.bills.filter((b) => b.accountId === a.id), facts = setup.cards.find((c) => c.accountId === a.id)
  const asked = route.params.get('bill'), oldest = bills.findLast((b) => !b.paidOn)
  const chosen = asked === 'next' && a.sinceBill !== null ? undefined : bills.find((b) => b.id === Number(asked)) ?? oldest ?? (a.sinceBill === null ? bills[0] : undefined)
  const due = waiting(bills, a.id), part = share(a, setup.bills)
  const label = oldest ? `To pay by ${day(oldest.dueDate, setup.today)}` : 'Nothing to pay'
  const more: [string, string][] = []
  if (a.sinceBill !== null) more.push(['Not billed yet', rupees(a.sinceBill)])
  if (a.sinceBill !== null && a.creditLimit) more.push(['Limit left', rupees(a.creditLimit - due - a.sinceBill)])
  return (
    <>
      <a className="back" href="#/accounts">Cards and accounts</a>
      <PageHead title={a.name} tools={<div className="head-tools"><button onClick={() => open(<EditAccount account={a} />)}><Mark name="edit" />Edit card</button><button className="primary" onClick={() => open(<AddBill accountId={a.id} />)}><Mark name="add" />Add bill</button></div>}
        label={label} figure={due} facts={more} />
      {!threaded && <dl className="standing">{[[label, rupees(due)], ...more].map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
      <div className="card-page">
        <div className="card-side">
          <Drawn kind="card" name={a.name} last4={a.last4 ?? ''} foot={a.creditLimit ? `Limit ${rupees(a.creditLimit)}` : ''} />
          <section className="paper">
            <h2>Limit used</h2>
            <p>{limitUsed(a, setup.bills)}</p>
            {part !== null && <div className="bar"><i className={part > 100 ? 'over' : ''} style={{ width: `${Math.min(100, part)}%` }} /></div>}
          </section>
          {facts && <section className="paper"><div className="block-head"><h2>Is it worth it</h2><button className="small" onClick={() => open(<EditTerms facts={facts} name={a.name} />)}>Fee and rewards</button></div><CardWorth facts={facts} /></section>}
        </div>
        <div>
          {bills.length === 0 ? <section className="paper"><h2>No bills yet</h2><p className="hint">Add the last bill of this card. Then this page shows what is due, what is not billed yet and what each bill was spent on.</p></section> : <>
            <section className="paper"><h2>Bills</h2><BillBars account={a} bills={bills} chosen={chosen} /></section>
            <BillDetail key={chosen?.id ?? 'next'} account={a} bill={chosen} />
          </>}
          <p className="row-actions"><button onClick={() => go('transactions', { account: a.id })}><Mark name="list" />See all entries of this card</button></p>
        </div>
      </div>
    </>
  )
}
