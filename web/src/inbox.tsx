import { useContext, useEffect, useState } from 'react'
import { iconFor } from '../../shared/icons.ts'
import type { InboxItem, MailBox, Mailboxes } from '../../shared/types.ts'
import { EditAccount, ImportStatement, useAct } from './dialogs.tsx'
import { Sticker } from './feed.tsx'
import { WhoContext } from './login.tsx'
import { api, day, inside, request, useData } from './lib.ts'
import type { Route } from './lib.ts'
import { CategoryOptions, Choice, Dialog, Empty, Field, Form, Money, PageHead, Problem, str, useLedger, useSaving } from './ui.tsx'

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

/** Takes the key file from Google. This is done once for each copy of Bahi. */
function GoogleKey({ saved }: { saved: () => void }) {
  const { changed } = useLedger()
  const { busy, error, run } = useSaving()
  const take = (file: File | undefined) => {
    if (file) void run(async () => {
      if (file.size > 5000) throw new Error('That is not a key file from Google. Its name starts with client_secret and ends in .json.')
      await request('google_key', 'PUT', { file: await file.text() })
      changed(); saved()
    })
  }
  return (
    <div className="own-key">
      <p>Google asks every app for a key of its own. Make it once, and after that connecting is one button. It is free.</p>
      <ol>
        <li>Make a {link('https://console.cloud.google.com/projectcreate', 'project')} with any name.</li>
        <li>Turn on the {link('https://console.cloud.google.com/apis/library/gmail.googleapis.com', 'Gmail API')}.</li>
        <li>Set up the {link('https://console.cloud.google.com/auth/overview', 'app')} as External, then press <b>Publish app</b> under {link('https://console.cloud.google.com/auth/audience', 'Audience')}. Otherwise Google signs you out every 7 days.</li>
        <li>Make a {link('https://console.cloud.google.com/auth/clients/create', 'client')} of the type <b>Desktop app</b>, and press <b>Download JSON</b>.</li>
      </ol>
      <label className="drop" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); take(e.dataTransfer.files[0]) }}>
        <input type="file" accept=".json,application/json" disabled={busy} onChange={(e) => { take(e.target.files?.[0]); e.target.value = '' }} />
        <strong>Choose the downloaded file</strong>
        <span>or drop it here. It stays in the data folder on this computer.</span>
      </label>
      {error && <Problem text={error} />}
    </div>
  )
}

/** Sends the person to Google to allow reading, and says first what is read and where it stays. */
function ConnectGmail() {
  const { setup } = useLedger(), { on, me } = useContext(WhoContext)
  const [days, setDays] = useState<keyof typeof BACK>(90), [again, setAgain] = useState(false)
  const mayKey = !on || me?.owner === true
  if (setup.demo || inside) return (
    <Dialog title="Connect Gmail"><Promises /><p className="hint">This is the demo, so its inbox has made up mails. In your own copy of Bahi, this is where you sign in to Google.</p></Dialog>
  )
  if (again || !setup.mail.hasKey) return (
    <Dialog title="Set up Google once">{mayKey ? <GoogleKey saved={() => setAgain(false)} /> : <p>The owner of this Bahi has to set up Google first, under Inbox. After that, you connect your own Gmail with one button.</p>}</Dialog>
  )
  return (
    <Dialog title="Connect Gmail">
      <Promises />
      <Form action="Continue with Google" done="Opening Google" extra={mayKey && <button type="button" onClick={() => setAgain(true)}>Change the key</button>} save={async () => {
        const { url } = await api<{ url: string }>('gmail/connect', 'POST', { days: String(days) })
        location.assign(url)
      }}>
        <div className="wide"><span className="legend">Read mails from the last</span><Choice label="Read mails from the last" options={BACK} value={String(days) as '30'} pick={(d) => setDays(Number(d) as 30)} /></div>
        <p className="hint wide">Google will warn that it has not checked this app. That is expected, because the key belongs to this copy of Bahi. Choose Advanced and go on.</p>
      </Form>
    </Dialog>
  )
}

const Promises = () => (
  <ul className="promises">
    <li><Sticker icon="bank" /><p><b>Only mails from banks and card companies</b><small>Google's permission covers your whole mailbox, but Bahi asks for these alone.</small></p></li>
    <li><Sticker icon="eye" /><p><b>Reading only</b><small>It cannot send, change or delete a mail.</small></p></li>
    <li><Sticker icon="home" /><p><b>Everything stays on this computer</b><small>Your mails go from Google to this app and nowhere else.</small></p></li>
  </ul>
)

interface Step { found: number; left: number; total: number; wait: number }
/** Reads every waiting mail of one mailbox a few at a time, and says how far it is after each step. Gives how many payments and bills were new. */
async function readAll(email: string, step: (s: Step) => void) {
  let all = 0, before = Infinity, stuck = 0
  for (let left = 1; left > 0;) {
    const s = await api<Step>('gmail/read', 'POST', { email })
    all += s.found
    left = s.left
    step(s)
    // Google sets a limit for each minute. Waiting it out is normal, but not many times with nothing read in between.
    stuck = s.wait && left >= before ? stuck + 1 : 0
    before = left
    if (stuck > 4) throw new Error('Google keeps asking to slow down. What was read so far is kept. Try again in an hour.')
    if (left && s.wait) await new Promise((done) => setTimeout(done, s.wait * 1000))
  }
  return all
}
/** How often new mails are looked for while the app is open. */
const EVERY = 5 * 60_000
const isStale = (mail: MailBox) => !mail.ended && (!mail.readAt || Date.now() - mail.readAt > EVERY)

/** Reads new mails quietly while the app is open. On the inbox the first read is done in view. */
export function useMailAtStart(mail: Mailboxes | undefined, elsewhere: boolean, changed: () => void) {
  const known = mail !== undefined
  const quietly = (boxes: MailBox[]) => { for (const b of boxes) readAll(b.email, (s) => { if (s.found) changed() }).catch(() => {}) }
  useEffect(() => { if (mail && elsewhere) quietly(mail.boxes.filter(isStale)) }, [known])
  const boxes = mail?.boxes.filter((b) => !b.ended) ?? [], names = boxes.map((b) => b.email).join()
  useEffect(() => {
    if (!names) return
    const timer = setInterval(() => { if (!document.hidden) quietly(boxes) }, EVERY)
    return () => clearInterval(timer)
  }, [names])
}

const CAME_BACK: Record<string, string> = {
  refused: 'Gmail was not connected, because reading mails was not allowed on Google\'s page. Tick the box for Gmail there and try again.',
  late: 'That sign-in took too long or was already used. Try again.', failed: 'Google did not accept the sign-in. Try again. If it fails again, the key may have been deleted at Google: press Connect Gmail, then Change the key.',
}

/** One connected mailbox. It reads new mails by itself when the last time was a while ago. */
function Mailbox({ box }: { box: MailBox }) {
  const { open, changed, say } = useLedger()
  const act = useAct()
  const [progress, setProgress] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const read = async () => {
    setError(null)
    setProgress('Looking for mails')
    try {
      const found = await readAll(box.email, (s) => {
        // Google allows about 90 mails a minute.
        if (s.left) setProgress(s.total ? `Read ${s.total - s.left} of ${s.total} mails${s.left > 90 ? `, about ${Math.ceil(s.left / 90)} min left` : ''}` : 'Google asked to slow down. Going on in a minute')
        if (s.found) changed()
      })
      say(found ? `${found} new from your mail` : 'Nothing new in your mail')
    } catch (reason) { setError((reason as Error).message) }
    setProgress(null)
    changed()
  }
  useEffect(() => { if (isStale(box)) void read() }, [])
  const last = box.ended ? 'Google has ended the connection' : box.readAt ? `Read ${new Date(box.readAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}` : 'Not read yet'
  return (
    <li>
      <Sticker icon="mail" />
      <p><b>{box.email}</b><small role="status">{progress ?? last}</small></p>
      <div className="head-tools">
        <button aria-label={`Disconnect ${box.email}`} onClick={async () => { const { told } = await api<{ told: boolean }>('gmail', 'DELETE', { email: box.email }); await act(async () => {}, told ? 'Gmail disconnected' : 'Disconnected here. Google could not be told, so remove Bahi in your Google account too') }}>Disconnect</button>
        {box.ended ? <button className="primary" onClick={() => open(<ConnectGmail />)}>Connect again</button> : <button disabled={progress !== null} onClick={read}>Read now</button>}
      </div>
      {error && <Problem text={error} />}
    </li>
  )
}

/** Every connected mailbox, and the way to connect one more. */
function MailboxList({ cameBack }: { cameBack: string | null }) {
  const { setup: { mail }, open } = useLedger()
  const act = useAct()
  const [error] = useState(cameBack && CAME_BACK[cameBack])
  useEffect(() => { if (cameBack) history.replaceState(null, '', '#/inbox') }, [cameBack])
  const none = mail.boxes.length === 0
  return (
    <section className="mailbox" aria-label="Gmail">
      <ul>
        {/* A box that is connected again starts over, so its key changes with its state. */}
        {mail.boxes.map((b) => <Mailbox key={`${b.email} ${b.ended}`} box={b} />)}
        {none && <li><Sticker icon="mail" /><p><b>Let your bank's mails fill this in</b><small>Connect Gmail and payments and bills arrive here by themselves.</small></p><div className="head-tools"><button className="primary" onClick={() => open(<ConnectGmail />)}>Connect Gmail</button></div></li>}
      </ul>
      {!none && <div className="mailbox-foot">
        <label className="check auto"><input type="checkbox" checked={mail.auto} onChange={(e) => act(() => api('gmail/auto', 'PUT', { auto: e.target.checked }), e.target.checked ? 'New payments go in by themselves' : 'New payments wait for you here')} /> Add payments and bills by themselves when the card or account is known</label>
        <button onClick={() => open(<ConnectGmail />)}>Add another Gmail</button>
      </div>}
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
      <MailboxList cameBack={route.params.get('mail')} />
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
