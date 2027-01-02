import { useEffect, useState } from 'react'
import { iconFor } from '../../shared/icons.ts'
import type { InboxItem, MailBox } from '../../shared/types.ts'
import { EditAccount, ImportStatement, useAct } from './dialogs.tsx'
import { Sticker } from './feed.tsx'
import { api, day, inside, useData } from './lib.ts'
import type { Route } from './lib.ts'
import { CategoryOptions, Choice, Dialog, Empty, Field, Form, Money, PageHead, Problem, str, useLedger } from './ui.tsx'

/** Puts the text of mails or SMS messages into the inbox, for people who would rather not connect their mail. */
function PasteMail() {
  return (
    <Dialog title="Paste a message">
      <Form action="Read it" done="Found. Check it in the inbox" save={(f) => api('inbox', 'POST', { text: str(f, 'text') })}>
        <Field label="What the bank sent" hint="One mail, or any number of SMS messages. Only the payments and bills found in them are kept." wide><textarea name="text" rows={8} required maxLength={20000} data-first /></Field>
      </Form>
    </Dialog>
  )
}

const BACK = { 30: 'A month', 90: '3 months', 365: 'A year' }
const link = (href: string, text: string) => <a href={href} target="_blank" rel="noreferrer">{text}</a>

/** Sends the person to Google to allow reading, and says first what is read and where it stays. */
function ConnectGmail() {
  const { setup } = useLedger()
  const [days, setDays] = useState<keyof typeof BACK>(90)
  const demo = setup.demo || inside !== null
  const key = (
    <>
      <Field label="Client ID" wide><input name="clientId" required={setup.mail.ownKey} autoComplete="off" spellCheck={false} /></Field>
      <Field label="Client secret" wide><input name="clientSecret" type="password" required={setup.mail.ownKey} autoComplete="off" /></Field>
    </>
  )
  return (
    <Dialog title="Connect Gmail">
      <ul className="promises">
        <li><Sticker icon="bank" /><p><b>Only mails from banks and card companies</b><small>Google's permission covers your whole mailbox, but Bahi asks for these alone.</small></p></li>
        <li><Sticker icon="eye" /><p><b>Reading only</b><small>It cannot send, change or delete a mail.</small></p></li>
        <li><Sticker icon="home" /><p><b>Everything stays on this computer</b><small>Your mails go from Google to this app and nowhere else.</small></p></li>
      </ul>
      {demo ? <p className="hint">This is the demo, so its inbox has made up mails. In your own copy of Bahi, this is where you sign in to Google.</p> : (
        <Form action="Go to Google" done="Opening Google" save={async (f) => {
          const { url } = await api<{ url: string }>('gmail/connect', 'POST', { days: String(days), clientId: str(f, 'clientId'), clientSecret: str(f, 'clientSecret') })
          location.assign(url)
        }}>
          <div className="wide"><span className="legend">Read mails from the last</span><Choice label="Read mails from the last" options={BACK} value={String(days) as '30'} pick={(d) => setDays(Number(d) as 30)} /></div>
          {setup.mail.ownKey && <details className="wide own-key">
            <summary>How to get a Google key</summary>
            <ol>
              <li>Make a project in {link('https://console.cloud.google.com/projectcreate', 'Google Cloud')}. It is free.</li>
              <li>Turn on the {link('https://console.cloud.google.com/apis/library/gmail.googleapis.com', 'Gmail API')} for it.</li>
              <li>Under {link('https://console.cloud.google.com/auth/overview', 'Google Auth Platform')}, set up the app as External, then press <b>Publish app</b> under Audience. An app left in testing is signed out every 7 days.</li>
              <li>Under {link('https://console.cloud.google.com/auth/clients', 'Clients')}, make a client of the type <b>Desktop app</b> and copy its ID and secret here.</li>
            </ol>
            <p className="hint">Google will warn that it has not checked the app. The app is your own, so choose Advanced and go on.</p>
          </details>}
          {key}
        </Form>
      )}
    </Dialog>
  )
}

/** Reads every waiting mail a few at a time, and says how far it is after each step. Gives how many payments and bills were new. */
async function readAll(step: (s: { found: number; left: number; total: number }) => void) {
  let all = 0
  for (let left = 1; left > 0;) {
    const s = await api<{ found: number; left: number; total: number }>('gmail/read', 'POST', {})
    all += s.found
    left = s.left
    step(s)
  }
  return all
}
/** How often new mails are looked for while the app is open. */
const EVERY = 5 * 60_000
const isStale = (mail: MailBox) => mail.email !== null && !mail.ended && (!mail.readAt || Date.now() - mail.readAt > EVERY)

/** Reads new mails quietly while the app is open. On the inbox the first read is done in view. */
export function useMailAtStart(mail: MailBox | undefined, elsewhere: boolean, changed: () => void) {
  const known = mail !== undefined
  useEffect(() => { if (mail && elsewhere && isStale(mail)) readAll((s) => { if (s.found) changed() }).catch(() => {}) }, [known])
  const box = mail && !mail.ended ? mail.email : null
  useEffect(() => {
    if (!box) return
    const timer = setInterval(() => { if (!document.hidden) readAll((s) => { if (s.found) changed() }).catch(() => {}) }, EVERY)
    return () => clearInterval(timer)
  }, [box])
}

const CAME_BACK: Record<string, string> = {
  refused: 'Gmail was not connected, because reading mails was not allowed on Google\'s page. Tick the box for Gmail there and try again.',
  late: 'That sign-in took too long or was already used. Try again.', failed: 'Google did not accept the sign-in. Check the client ID and secret, then try again.',
}

/** The connected mailbox, or the way to connect one. It reads new mails by itself when the last time was a while ago. */
function Mailbox({ cameBack }: { cameBack: string | null }) {
  const { setup: { mail }, open, changed, say } = useLedger()
  const act = useAct()
  const [progress, setProgress] = useState<string | null>(null)
  const [error, setError] = useState(cameBack && CAME_BACK[cameBack])
  const read = async () => {
    setError(null)
    setProgress('Looking for mails')
    try {
      const found = await readAll((s) => {
        if (s.left) setProgress(`Read ${s.total - s.left} of ${s.total} mails`)
        if (s.found) changed()
      })
      say(found ? `${found} new from your mail` : 'Nothing new in your mail')
    } catch (reason) { setError((reason as Error).message) }
    setProgress(null)
    changed()
  }
  useEffect(() => { if (isStale(mail)) void read() }, [mail.email])
  useEffect(() => { if (cameBack) history.replaceState(null, '', '#/inbox') }, [cameBack])
  return (
    <section className="mailbox">
      <Sticker icon="mail" />
      {mail.email ? <p><b>{mail.email}</b><small role="status">{progress ?? (mail.ended ? 'Google has ended the connection' : mail.readAt ? `Read ${new Date(mail.readAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}` : 'Not read yet')}</small></p>
        : <p><b>Let your bank's mails fill this in</b><small>Connect Gmail and payments and bills arrive here by themselves.</small></p>}
      <div className="head-tools">
        {mail.email && <button onClick={async () => { const { told } = await api<{ told: boolean }>('gmail', 'DELETE'); await act(async () => {}, told ? 'Gmail disconnected' : 'Disconnected here. Google could not be told, so remove Bahi in your Google account too') }}>Disconnect</button>}
        {mail.email && !mail.ended ? <button className="primary" disabled={progress !== null} onClick={read}>Read now</button> : <button className="primary" onClick={() => open(<ConnectGmail />)}>Connect Gmail</button>}
      </div>
      {mail.email && !mail.ended && <label className="check auto"><input type="checkbox" checked={mail.auto} onChange={(e) => act(() => api('gmail/auto', 'PUT', { auto: e.target.checked }), e.target.checked ? 'New payments go in by themselves' : 'New payments wait for you here')} /> Add payments and bills by themselves when the card or account is known</label>}
      {error && <Problem text={error} />}
    </section>
  )
}

/** Payments and bills found in mails, waiting for a yes or a no. */
export function InboxPage({ route }: { route: Route }) {
  const { setup, version, open } = useLedger()
  const act = useAct()
  const { data, error } = useData<InboxItem[]>('inbox', version)
  const [picked, setPicked] = useState<Record<number, number | null>>({})
  const [going, setGoing] = useState<ReadonlySet<number>>(new Set())
  if (error) return <Problem text={error} />
  if (!data) return null
  const categoryOf = (i: InboxItem) => (i.id in picked ? picked[i.id] : i.categoryId)
  const leave = async (items: InboxItem[], work: () => Promise<unknown>, done: string) => {
    setGoing(new Set(items.map((i) => i.id)))
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) await new Promise((r) => setTimeout(r, 220))
    await act(work, done)
    setGoing(new Set())
  }
  const add = (items: InboxItem[], again = false) => leave(items, () => api('inbox/add', 'POST', { items: items.map((i) => ({ id: i.id, categoryId: categoryOf(i), again })) }), items.length === 1 && (again || !items[0].have) ? 'Written in your book' : `${items.length} done`)
  const skip = (items: InboxItem[]) => leave(items, () => api('inbox/skip', 'POST', { ids: items.map((i) => i.id) }), items.length === 1 ? 'Skipped' : `${items.length} skipped`)

  const found = data.filter((i) => i.kind !== 'unread')
  const fresh = found.filter((i) => i.accountId !== null && i.have === null), same = found.filter((i) => i.accountId !== null && i.have !== null)
  const unknown = [...Map.groupBy(found.filter((i) => i.accountId === null), (i) => i.last4 ?? '')], unread = data.filter((i) => i.kind === 'unread')
  const accounts = [...Map.groupBy(fresh, (i) => i.accountId!)]
  const nameOf = (id: number) => setup.accounts.find((a) => a.id === id)?.name ?? ''
  const row = (i: InboxItem, actions: React.ReactNode) => {
    const category = setup.categories.find((c) => c.id === categoryOf(i)), bill = i.kind === 'bill'
    const who = bill ? 'Card bill' : i.who!
    return (
      <li key={i.id} className={going.has(i.id) ? 'going' : undefined}>
        <Sticker icon={bill ? 'receipt' : iconFor(who, category, i.amount!)} />
        <span className="who"><b>{who}</b><small>{bill ? `Due ${day(i.dueOn!, setup.today)}` : day(i.date!, setup.today)}, from {i.sender}</small>{i.pays && <small className="pays">Pays the {i.pays.card} bill</small>}</span>
        <span className={!bill && i.amount! > 0 ? 'amt plus' : 'amt'}><Money paise={i.amount!} exact sign={!bill} /></span>
        <span className="inbox-actions">{actions}</span>
      </li>
    )
  }
  const openPdf = (i: InboxItem) => i.attached && <button onClick={() => open(<ImportStatement mail={i} />)}>Open its PDF</button>
  return (
    <>
      <PageHead title="Inbox" tools={<div className="head-tools"><button onClick={() => open(<PasteMail />)}>Paste a message</button>{fresh.length > 1 && <button className="primary" onClick={() => add(fresh)}>Add all {fresh.length}</button>}</div>} />
      <Mailbox cameBack={route.params.get('mail')} />
      {data.length === 0 && <Empty title="All caught up"><p>Payments and bills found in your bank's mails wait here until you add them.</p></Empty>}
      {accounts.map(([id, items]) => (
        <section key={id} className="sheet inbox">
          <h2>{nameOf(id)}</h2>
          <ul>{items.map((i) => row(i, <>
            {i.kind === 'entry' && <select aria-label={`Category for ${i.who}`} value={categoryOf(i) ?? ''} onChange={(e) => setPicked({ ...picked, [i.id]: e.target.value ? Number(e.target.value) : null })}><CategoryOptions blank="Not sorted yet" /></select>}
            {openPdf(i)}<button onClick={() => skip([i])}>Skip</button><button className="primary" onClick={() => add([i])}>Add</button>
          </>))}</ul>
        </section>
      ))}
      {unknown.map(([last4, items]) => (
        <section key={last4} className="sheet inbox">
          <h2>{last4 ? `Ending ${last4}, not in your book yet` : 'No card or account named'}</h2>
          {last4 && <div className="which"><label>Which one is it? <select value="" onChange={(e) => act(() => api('inbox/account', 'POST', { last4, accountId: Number(e.target.value) }), 'Remembered for the next mails too')}>
            <option value="">Choose</option>{setup.accounts.filter((a) => !a.closed && a.kind !== 'cash').map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
            <button onClick={() => open(<EditAccount start="card" last4={last4} />)}>Add a new card</button></div>}
          <ul>{items.map((i) => row(i, <button onClick={() => skip([i])}>Skip</button>))}</ul>
        </section>
      ))}
      {same.length > 0 && (
        <section className="sheet inbox">
          <h2><span>Already in your book</span><button onClick={() => add(same)}>Clear {same.length === 1 ? 'it' : `all ${same.length}`}</button></h2>
          <ul>{same.map((i) => row(i, <button onClick={() => add([i], true)}>Add anyway</button>))}</ul>
        </section>
      )}
      {unread.length > 0 && (
        <section className="sheet inbox">
          <h2><span>Could not read</span><button onClick={() => skip(unread)}>Clear {unread.length === 1 ? 'it' : `all ${unread.length}`}</button></h2>
          <p className="hint">These are about money, but nothing could be taken from their text. Open the attached statement here, or add what matters by hand.</p>
          <ul>{unread.map((i) => <li key={i.id} className={going.has(i.id) ? 'going' : undefined}><Sticker icon="mail" /><span className="who"><b>{i.subject}</b><small>{day(i.receivedOn, setup.today)}, from {i.sender}</small></span>{i.attached && <span className="inbox-actions">{openPdf(i)}</span>}</li>)}</ul>
        </section>
      )}
    </>
  )
}
