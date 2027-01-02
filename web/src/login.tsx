import { createContext, useContext, useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import type { Profile, SignedIn } from '../../shared/types.ts'
import { Mark } from './icons.tsx'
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
export function SignIn({ codes, again }: { codes: boolean; again: () => Promise<void> }) {
  const [error, setError] = useState(''), [busy, setBusy] = useState(false)
  // Goes with the code that was emailed. While it is there, the code is asked for instead of the password.
  const [ticket, setTicket] = useState<string | null>(null)
  const login = useRef<HTMLInputElement>(null)
  useEffect(() => { document.title = 'Sign in | Bahi' }, [])
  const attempt = async (work: () => Promise<unknown>) => {
    setBusy(true); setError('')
    try { await work() } catch (reason) { setError((reason as Error).message) }
    setBusy(false)
  }
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    void attempt(async () => {
      if (ticket) await request('login/code/check', 'POST', { ticket, code: str(f, 'code'), password: f.get('password') })
      else await request('login', 'POST', { login: str(f, 'login'), password: f.get('password') })
      await again()
    })
  }
  const email = () => {
    if (login.current!.reportValidity()) void attempt(async () => setTicket((await request<{ ticket: string }>('login/code', 'POST', { login: login.current!.value })).ticket))
  }
  return (
    <main className="sign-in">
      <form className="paper" onSubmit={submit}>
        <h1><img src="/icon.svg" alt="" />Sign in to Bahi</h1>
        <Field label="Phone number or name"><input ref={login} name="login" required readOnly={ticket !== null} maxLength={40} autoComplete="username" autoCapitalize="none" spellCheck={false} autoFocus /></Field>
        {ticket ? <>
          <p role="status">If this login has an email address, a code is on its way to it. It works for 10 minutes.</p>
          <Field label="Code from the email"><input name="code" required autoFocus inputMode="numeric" pattern="\s*(\d\s*){8}" title="Eight digits" maxLength={16} autoComplete="one-time-code" /></Field>
          <Field key="fresh" label="New password (optional)" hint="Only if you forgot yours. At least 10 characters"><input name="password" type="password" minLength={10} maxLength={200} autoComplete="new-password" /></Field>
        </> : <Field key="known" label="Password"><input name="password" type="password" required maxLength={200} autoComplete="current-password" /></Field>}
        {error && <Problem text={error} />}
        <button className="primary" disabled={busy} aria-busy={busy}>Sign in</button>
        {ticket ? <button type="button" disabled={busy} onClick={() => { setTicket(null); setError('') }}>Back</button>
          : codes && <button type="button" disabled={busy} onClick={email}>Email me a code instead</button>}
        <details><summary>Forgot your password?</summary><p>{codes && 'Ask for a code by email, if you added your address under Settings. '}Otherwise ask the owner of this Bahi for a new one. If you are the owner, run <code>npm run password</code> on the computer that holds the books.</p></details>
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

/** Sets the Gmail account that codes are sent from. */
function Sender() {
  const { me, again } = useContext(WhoContext)
  return (
    <Dialog title="Email codes">
      <p>Bahi sends the codes from your own Gmail, which is free. Google gives you a separate password for this, called an app password:</p>
      <ol className="steps">
        <li>Turn on <a href="https://myaccount.google.com/signinoptions/twosv" target="_blank" rel="noreferrer">2-Step Verification</a> for your Google account.</li>
        <li>Make one on the page <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noreferrer">App passwords</a>, with any name, and copy its 16 letters here.</li>
      </ol>
      <p className="hint">It is kept in the data folder on this computer, and gives access to mail on that account. You can delete it at Google at any time.</p>
      <Form action="Send a test and save" done="Codes can be emailed now" save={async (f) => { await request('login/sender', 'PUT', { email: str(f, 'email'), app_password: str(f, 'app_password'), old: f.get('old') }); await again() }}>
        <Field label="Gmail address" wide><input name="email" type="email" required maxLength={100} defaultValue={me?.email ?? ''} autoComplete="email" data-first /></Field>
        <Field label="App password from Google" wide><input name="app_password" type="password" required maxLength={40} autoComplete="off" /></Field>
        <Password name="old" label="Your Bahi password" />
      </Form>
    </Dialog>
  )
}

/** Sets where your own codes go. */
function YourEmail() {
  const { me, again } = useContext(WhoContext)
  return (
    <Dialog title="Your email address">
      <p className="hint">Codes to sign in go here. Whoever can read this mailbox can open your books. Leave it empty to get no codes.</p>
      <Form action="Save address" done="Address saved" save={async (f) => { await request('login/email', 'PUT', { email: str(f, 'email'), old: f.get('old') }); await again() }}>
        <Field label="Email address" wide><input name="email" type="email" maxLength={100} defaultValue={me?.email ?? ''} autoComplete="email" data-first /></Field>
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
  const { on, codes, me, again } = useContext(WhoContext), { open, version } = useLedger()
  const [all, setAll] = useState<Profile[]>([]), [error, setError] = useState('')
  useEffect(() => { if (me?.owner) request<Profile[]>('profiles').then(setAll, (e: Error) => setError(e.message)) }, [me, version])
  if (!on || !me) return (
    <section className="block paper"><header className="block-head"><h2>Profiles and login</h2><button onClick={() => open(<NewProfile first />)}>Turn on the login</button></header>
      <p className="hint">Anyone who uses this computer can open these books. With a login, each person signs in with a phone number or a name, and sees only their own books.</p>
    </section>
  )
  const others = all.filter((p) => !p.owner)
  return (
    <section className="block paper"><header className="block-head"><h2>Profiles and login</h2>{me.owner && <button onClick={() => open(<NewProfile />)}><Mark name="add" />Add a profile</button>}</header>
      {error && <Problem text={error} />}
      <ul className="tasks">
        <li><p><b>{me.name}</b><small>{me.login}, signed in now</small></p><span className="task-buttons"><button onClick={() => open(<NewPassword />)}>Change password</button><SignOut /></span></li>
        {codes && <li><p><b>Your codes</b><small>{me.email ? `Go to ${me.email}` : 'Add an email address to sign in with a code'}</small></p><button onClick={() => open(<YourEmail />)}>{me.email ? 'Change address' : 'Add address'}</button></li>}
        {me.owner && <li><p><b>Sign in with an email code</b><small>{codes ? 'On. Anyone who added an address can use it.' : 'Free, through your own Gmail. Also helps with a forgotten password.'}</small></p>
          {codes ? <ActButton done="No more codes are sent" work={async () => { await request('login/sender', 'DELETE'); await again() }}>Turn off codes</ActButton> : <button onClick={() => open(<Sender />)}>Set up</button>}</li>}
        {others.map((p) => <li key={p.id}><p><b>{p.name}</b><small>{p.login}</small></p><span className="task-buttons"><button onClick={() => open(<NewPassword of={p} />)}>New password</button><button className="danger" onClick={() => open(<DeleteProfile of={p} />)}><Mark name="remove" />Delete</button></span></li>)}
        {me.owner && others.length === 0 && <li><p><b>Turn off the login</b><small>Opens Bahi without a password again.</small></p><button className="danger" onClick={() => open(<TurnOff />)}>Turn off</button></li>}
      </ul>
      <p className="hint">{me.owner ? 'A login keeps people apart in the app. The files on this computer are not encrypted, so whoever can open its folders can read them.' : 'The owner of this Bahi runs the computer your books are on, and can open its files.'}</p>
    </section>
  )
}
