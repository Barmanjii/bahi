import { useState } from 'react'
import type { CardFacts } from '../../shared/types.ts'
import { useAct } from './dialogs.tsx'
import { api, day, rupees } from './lib.ts'
import { AmountInput, Dialog, Field, Form, Money, money, str, useLedger } from './ui.tsx'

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
      <div className="scroll"><table className="sheet"><thead><tr><th>Card</th><th className="right">Ahead or behind</th><th className="right">Spent this card year</th><th className="right">Came back</th><th className="right">Next fee</th></tr></thead>
        <tbody>{rows.map((c) => {
          const fee = skipped(c) ? 0 : c.fee, net = gained(c) - fee
          return <tr key={c.accountId}><td><strong>{setup.accounts.find((a) => a.id === c.accountId)?.name}</strong></td><td className="right">{c.back === null ? '' : <>{net < 0 ? 'Behind by ' : 'Ahead by '}<Money paise={Math.abs(net)} /></>}</td><td className="right"><Money paise={c.spent} /></td>
            <td className="right">{c.back === null ? 'Not set' : <Money paise={gained(c)} />}</td><td className="right">{fee ? <Money paise={fee} /> : c.fee ? 'Skipped' : 'None'}</td>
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
        <div className="switch wide" role="group" aria-label="Kind">
          <button type="button" aria-pressed={side === 'good'} onClick={() => setSide('good')}>Good</button>
          <button type="button" aria-pressed={side === 'bad'} onClick={() => setSide('bad')}>Bad</button>
        </div>
        <Field label="What it is" wide><input name="text" required maxLength={120} autoComplete="off" autoFocus /></Field>
        {side === 'good' && <Field label="Times a year" hint="Only if it runs out, such as lounge visits"><input name="times" type="number" min="1" max="999" /></Field>}
      </Form>
    </Dialog>
  )
}
