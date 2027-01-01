import { useState } from 'react'
import { emojiFor } from '../../shared/emoji.ts'
import { GROUPS } from '../../shared/repeating.ts'
import type { Group } from '../../shared/repeating.ts'
import type { Planned } from '../../shared/types.ts'
import { useAct } from './dialogs.tsx'
import { api } from './lib.ts'
import { EVERY } from './policies.tsx'
import { AccountSelect, AmountInput, Choice, Dialog, Field, Form, idIn, money, str, useLedger } from './ui.tsx'

/** A payment that will come, such as rent or one SIP, so the month page can count it before it leaves the bank. */
export function EditPlanned({ plan: p }: { plan?: Planned }) {
  const { setup, close } = useLedger(), act = useAct()
  const [group, setGroup] = useState<Group>(p?.group ?? 'bill')
  return (
    <Dialog title={p ? p.name : 'Add a payment'}>
      <Form action={p ? 'Save payment' : 'Add payment'} done={p ? 'Payment saved' : 'Payment added'} writes={(f) => ({ name: str(f, 'name') ?? '', amount: money(f, 'amount', 'The amount') ?? 0, emoji: emojiFor(str(f, 'name') ?? '', GROUPS[group], null, -1) })}
        extra={p && <button type="button" className="danger" onClick={async () => { if (await act(() => api(`planned/${p.id}`, 'DELETE'), `${p.name} removed`)) close() }}>Remove</button>}
        save={(f) => api(p ? `planned/${p.id}` : 'planned', p ? 'PUT' : 'POST', { name: str(f, 'name'), group, amount: money(f, 'amount', 'The amount'), every: str(f, 'every'), dueOn: str(f, 'due'), endsOn: str(f, 'ends'), accountId: idIn(f, 'account'), note: str(f, 'note') })}>
        <Choice label="What it is" options={GROUPS} value={group} pick={setGroup} />
        <Field label="Amount" big><AmountInput name="amount" value={p?.amount} required /></Field>
        <Field label="Name" hint={group === 'sip' ? 'Add each fund on its own to see the split' : undefined} wide><input name="name" defaultValue={p?.name} required maxLength={60} autoComplete="off" /></Field>
        <Field label="Next payment"><input type="date" name="due" defaultValue={p?.dueOn ?? setup.today} required /></Field>
        <Field label="Paid"><select name="every" defaultValue={p?.every ?? 'month'}>{Object.entries(EVERY).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="Paid from"><AccountSelect name="account" value={p?.accountId} blank="Not set" /></Field>
        <Field label="Stops after" hint="Blank if it goes on"><input type="date" name="ends" defaultValue={p?.endsOn ?? ''} /></Field>
        <Field label="Note" wide><input name="note" defaultValue={p?.note ?? ''} maxLength={500} autoComplete="off" /></Field>
      </Form>
      <p className="hint">When your statement or mail brings this payment at the same amount, it is marked as paid by itself.</p>
    </Dialog>
  )
}
