import { useState } from 'react'
import { iconFor } from '../../shared/icons.ts'
import { guessGroup } from '../../shared/repeating.ts'
import type { Planned } from '../../shared/types.ts'
import { GroupPicker } from './groups.tsx'
import { api } from './lib.ts'
import { EVERY } from './policies.tsx'
import { ActButton, AccountSelect, AmountInput, Dialog, Field, Form, idIn, money, str, useLedger } from './ui.tsx'

/** A payment that will come, such as rent or one SIP, so the month page can count it before it leaves the bank. */
export function EditPlanned({ plan: p, into }: { plan?: Planned; into?: string }) {
  const { setup } = useLedger()
  const [group, setGroup] = useState(p?.label ?? into ?? setup.groupNames.bill), [chosen, setChosen] = useState(p !== undefined || into !== undefined)
  return (
    <Dialog title={p ? p.name : 'Add a payment'}>
      <p className="hint">When your statement or mail brings this payment at the same amount, it is marked as paid by itself.</p>
      <Form watch={(f) => { if (!chosen) setGroup(setup.groupNames[guessGroup(str(f, 'name') ?? '', null, null)]) }} action={p ? 'Save payment' : 'Add payment'} done={p ? 'Payment saved' : 'Payment added'} writes={(f) => ({ name: str(f, 'name') ?? '', amount: money(f, 'amount', 'The amount') ?? 0, icon: iconFor(str(f, 'name') ?? '', { name: group, kind: null }, -1) })}
        extra={p && <ActButton className="danger" sure="Yes, remove it" done={`${p.name} removed`} work={() => api(`planned/${p.id}`, 'DELETE')}>Remove</ActButton>}
        save={(f) => api(p ? `planned/${p.id}` : 'planned', p ? 'PUT' : 'POST', { name: str(f, 'name'), group, amount: money(f, 'amount', 'The amount'), every: str(f, 'every'), dueOn: str(f, 'due'), endsOn: str(f, 'ends'), accountId: idIn(f, 'account'), note: str(f, 'note') })}>
        <Field label="Amount" big><AmountInput name="amount" value={p?.amount} first={!p} required /></Field>
        <Field label="Name" hint={group === setup.groupNames.sip ? 'Add each fund on its own to see the split' : undefined} wide><input name="name" defaultValue={p?.name} required maxLength={60} autoComplete="off" /></Field>
        <Field label="Group" hint={chosen ? undefined : 'Picked for you. Change it, or make your own'} wide><GroupPicker value={group} pick={(g) => { setChosen(true); setGroup(g) }} /></Field>
        <Field label="Next payment"><input type="date" name="due" defaultValue={p?.dueOn ?? setup.today} required /></Field>
        <Field label="Paid"><select name="every" defaultValue={p?.every ?? 'month'}>{Object.entries(EVERY).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="Paid from"><AccountSelect name="account" value={p?.accountId} blank="Not set" /></Field>
        <Field label="Stops after" hint="Blank if it goes on"><input type="date" name="ends" defaultValue={p?.endsOn ?? ''} /></Field>
        <Field label="Note" wide><input name="note" defaultValue={p?.note ?? ''} maxLength={500} autoComplete="off" /></Field>
      </Form>
    </Dialog>
  )
}
