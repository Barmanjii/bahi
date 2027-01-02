import { createContext, useContext, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import type { Profile, SignedIn } from '../../shared/types.ts'
import { request } from './lib.ts'
import { ActButton, Dialog, Field, Form, Problem, str, useLedger } from './ui.tsx'

/** Who is signed in, and a way to ask again after it changed. */
export const WhoContext = createContext<SignedIn & { again: () => Promise<void> }>(null!)

const Password = ({ name = 'password', label = 'Password', fresh, hint }: { name?: string; label?: string; fresh?: boolean; hint?: string }) =>
  <Field label={label} hint={hint} wide><input name={name} type="password" required minLength={fresh ? 10 : undefined} maxLength={200} autoComplete={fresh ? 'new-password' : 'current-password'} /></Field>
const LONG = 'At least 10 characters. A few words together work well'

/** Refuses a new password that was not typed the same twice. */
function twice(f: FormData) {
  if (f.get('password') !== f.get('repeat')) throw new Error('The two passwords are not the same.')
  return f.get('password')
}

/** What someone sees before they sign in. */
export function SignIn({ again }: { again: () => Promise<void> }) {
  const [error, setError] = useState(''), [busy, setBusy] = useState(false)
  useEffect(() => { document.title = 'Sign in | Bahi' }, [])
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    setBusy(true); setError('')
    try { await request('login', 'POST', { login: str(f, 'login'), password: f.get('password') }); await again() }
    catch (reason) { setError((reason as Error).message); setBusy(false) }
  }
  return (
    <main className="sign-in">
      <form className="paper" onSubmit={submit}>
        <h1><img src="/icon.svg" alt="" />Sign in to Bahi</h1>
        <Field label="Phone number or name"><input name="login" required maxLength={40} autoComplete="username" autoCapitalize="none" spellCheck={false} autoFocus /></Field>
        <Field label="Password"><input name="password" type="password" required maxLength={200} autoComplete="current-password" /></Field>
        {error && <Problem text={error} />}
        <button className="primary" disabled={busy} aria-busy={busy}>Sign in</button>
        <details><summary>Forgot your password?</summary><p>Ask the owner of this Bahi for a new one. If you are the owner, run <code>npm run password</code> on the computer that holds the books.</p></details>
      </form>
    </main>
  )
}

/** Makes the first profile, which turns the login on, or one for somebody else. */
function NewProfile({ first }: { first?: boolean }) {
  const { again } = useContext(WhoContext)
  return (
    <Dialog title={first ? 'Turn on the login' : 'Add a profile'}>
      <p className="hint">{first ? 'The books you have now become yours. After this, everyone needs a login to open Bahi, and you can add profiles for others.' : 'They get books of their own. Neither of you sees the other\'s books here. Tell them the password yourself, and they can change it under Settings.'}</p>
      <Form action={first ? 'Turn on' : 'Add profile'} done={first ? 'The login is on' : 'Profile added'} save={async (f) => { await request('profiles', 'POST', { name: str(f, 'name'), login: str(f, 'login'), password: twice(f) }); await again() }}>
        <Field label={first ? 'Your name' : 'Name'} wide><input name="name" required maxLength={40} autoComplete="off" data-first /></Field>
        <Field label="Phone number or name to sign in with" hint="No message is sent to the number" wide><input name="login" required minLength={3} maxLength={40} autoComplete="username" autoCapitalize="none" spellCheck={false} /></Field>
        <Password fresh hint={LONG} /><Password fresh name="repeat" label="Password again" />
      </Form>
    </Dialog>
  )
}

/** Changes your own password, or gives somebody else a new one. */
function NewPassword({ of }: { of?: Profile }) {
  return (
    <Dialog title={of ? `New password for ${of.name}` : 'Change your password'}>
      <p className="hint">{of ? 'They are signed out everywhere. Tell them the new password yourself.' : 'You stay signed in here, and are signed out everywhere else.'}</p>
      <Form action="Save password" done="Password changed" save={(f) => request(of ? `profiles/${of.id}/password` : 'login/password', 'PUT', { old: f.get('old'), password: twice(f) })}>
        {!of && <Password name="old" label="Password now" />}
        <Password fresh label="New password" hint={LONG} /><Password fresh name="repeat" label="New password again" />
      </Form>
    </Dialog>
  )
}

function DeleteProfile({ of }: { of: Profile }) {
  return (
    <Dialog title={`Delete ${of.name}`}>
      <p>The profile and every book in it are removed from this computer for good. If they may want them back, let them export a copy first.</p>
      <Form danger action="Delete profile" done="Profile deleted" save={(f) => request(`profiles/${of.id}`, 'DELETE', { confirm: str(f, 'confirm') })}>
        <Field label={`Type ${of.name} to confirm`} wide><input name="confirm" autoComplete="off" data-first /></Field>
      </Form>
    </Dialog>
  )
}

function TurnOff() {
  const { again } = useContext(WhoContext)
  return (
    <Dialog title="Turn off the login">
      <p>Anyone who uses this computer can then open your books without a password.</p>
      <Form danger action="Turn off" done="The login is off" save={async (f) => { await request('login/off', 'POST', { old: f.get('old') }); await again() }}>
        <Password name="old" label="Your password" />
      </Form>
    </Dialog>
  )
}

/** Signs out on this device. */
export function SignOut() {
  const { on, again } = useContext(WhoContext)
  return on ? <ActButton done="Signed out" work={async () => { await request('login', 'DELETE'); await again() }}>Sign out</ActButton> : null
}

/** The profiles of this Bahi, in the settings. */
export function Profiles() {
  const { on, me } = useContext(WhoContext), { open, version } = useLedger()
  const [all, setAll] = useState<Profile[]>([]), [error, setError] = useState('')
  useEffect(() => { if (me?.owner) request<Profile[]>('profiles').then(setAll, (e: Error) => setError(e.message)) }, [me, version])
  if (!on || !me) return (
    <section className="block paper"><header className="block-head"><h2>Profiles and login</h2><button onClick={() => open(<NewProfile first />)}>Turn on the login</button></header>
      <p className="hint">Anyone who uses this computer can open these books. With a login, each person signs in with a phone number or a name, and sees only their own books.</p>
    </section>
  )
  const others = all.filter((p) => !p.owner)
  return (
    <section className="block paper"><header className="block-head"><h2>Profiles and login</h2>{me.owner && <button onClick={() => open(<NewProfile />)}>Add a profile</button>}</header>
      {error && <Problem text={error} />}
      <ul className="tasks">
        <li><p><b>{me.name}</b><small>{me.login}, signed in now</small></p><span className="task-buttons"><button onClick={() => open(<NewPassword />)}>Change password</button><SignOut /></span></li>
        {others.map((p) => <li key={p.id}><p><b>{p.name}</b><small>{p.login}</small></p><span className="task-buttons"><button onClick={() => open(<NewPassword of={p} />)}>New password</button><button className="danger" onClick={() => open(<DeleteProfile of={p} />)}>Delete</button></span></li>)}
        {me.owner && others.length === 0 && <li><p><b>Turn off the login</b><small>Opens Bahi without a password again.</small></p><button className="danger" onClick={() => open(<TurnOff />)}>Turn off</button></li>}
      </ul>
      <p className="hint">{me.owner ? 'A login keeps people apart in the app. The files on this computer are not encrypted, so whoever can open its folders can read them.' : 'The owner of this Bahi runs the computer your books are on, and can open its files.'}</p>
    </section>
  )
}
