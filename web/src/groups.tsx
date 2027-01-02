import { useState } from 'react'
import { iconFor } from '../../shared/icons.ts'
import type { IconName } from '../../shared/icons.ts'
import type { DueGroup, Setup } from '../../shared/types.ts'
import { api } from './lib.ts'
import { Dialog, Field, Form, str, useLedger } from './ui.tsx'

const PICTURE: Record<DueGroup, IconName> = { card: 'card', loan: 'bank', sip: 'growth', bill: 'home', subscription: 'bell', policy: 'shield' }
/** The built-in group with this name, or undefined for one that a person made. */
export const builtIn = (setup: Setup, label: string) => (Object.keys(PICTURE) as DueGroup[]).find((k) => setup.groupNames[k] === label)
/** The picture of a group: its own for a built-in one, and one that suits the name for the rest. */
export function groupIcon(setup: Setup, label: string) {
  const kind = builtIn(setup, label)
  return kind ? PICTURE[kind] : iconFor(label, null, -1)
}

/** Picks one of the groups, or takes the name of a new one. */
export function GroupPicker({ id, value, pick, blank }: { id?: string; value: string; pick: (name: string) => void; blank?: string }) {
  const { setup } = useLedger()
  const [fresh, setFresh] = useState(false)
  return (
    <span className="group-picker">
      <select id={id} aria-label={id ? undefined : 'Group'} value={fresh ? '+' : value} onChange={(e) => { const own = e.target.value === '+'; setFresh(own); pick(own ? '' : e.target.value) }}>
        {blank && <option value="">{blank}</option>}
        {setup.groups.map((g) => <option key={g}>{g}</option>)}
        <option value="+">Name a new group</option>
      </select>
      {fresh && <input aria-label="Name of the new group" value={value} onChange={(e) => pick(e.target.value)} placeholder="Such as Home or Kids" maxLength={40} required autoComplete="off" autoFocus />}
    </span>
  )
}

/** Gives a group another name. Everything in it stays. */
export function RenameGroup({ label }: { label: string }) {
  return (
    <Dialog title={`Rename ${label}`}>
      <Form action="Save name" done="Group renamed" save={(f) => api('groups', 'PUT', { from: label, to: str(f, 'to') })}>
        <Field label="Name" wide><input name="to" defaultValue={label} required maxLength={40} autoComplete="off" data-first /></Field>
      </Form>
    </Dialog>
  )
}
