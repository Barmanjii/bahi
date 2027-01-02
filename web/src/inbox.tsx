import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { iconFor } from '../../shared/icons.ts'
import type { InboxItem, MailBox, Mailboxes } from '../../shared/types.ts'
import { Mark } from './icons.tsx'
import { EditAccount, ImportStatement, useAct } from './dialogs.tsx'
import { Sticker } from './feed.tsx'
import { WhoContext } from './login.tsx'
import { api, currentBook, day, inside, monthName, request, useData } from './lib.ts'
import { CategoryOptions, Choice, Dialog, Field, Form, Money, Problem, str, useLedger, useSaving } from './ui.tsx'

/** Puts the text of mails or SMS messages into the inbox, for people who would rather not connect their mail. */
export function PasteMail() {
  return (
    <Dialog title="Paste a message">
      <Form action="Read it" done="Found. Check it on top of your entries" save={(f) => api('inbox', 'POST', { text: str(f, 'text') })}>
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
    <Dialog title="Set up Google once">{mayKey ? <GoogleKey saved={() => setAgain(false)} /> : <p>The owner of this Bahi has to set up Google first, under Settings. After that, you connect your own Gmail with one button.</p>}</Dialog>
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
  const book = currentBook()
  // Another book has mailboxes of its own.
  for (let left = 1; left > 0 && currentBook() === book;) {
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

interface Reading { /** What is being read now, by mailbox. */ progress: Record<string, string>; errors: Record<string, string>; read: (email: string) => Promise<number> }
/** The reading of mails, which goes on while the person moves between pages. */
export const MailContext = createContext<Reading>(null!)

/** Reads new mails by itself while the app is open, one reader for each mailbox. */
export function useMail(mail: Mailboxes | undefined, changed: () => void): Reading {
  const [progress, setProgress] = useState<Record<string, string>>({}), [errors, setErrors] = useState<Record<string, string>>({})
  const busy = useRef(new Map<string, Promise<number>>())
  const read = useCallback((email: string) => {
    const already = busy.current.get(email)
    if (already) return already
    const set = (to: typeof setProgress, text?: string) => to(({ [email]: _, ...rest }) => (text ? { ...rest, [email]: text } : rest))
    set(setErrors); set(setProgress, 'Looking for mails')
    const work = readAll(email, (s) => {
      // Google allows about 90 mails a minute.
      if (s.left) set(setProgress, s.total ? `Read ${s.total - s.left} of ${s.total} mails${s.left > 90 ? `, about ${Math.ceil(s.left / 90)} min left` : ''}` : 'Google asked to slow down. Going on in a minute')
      if (s.found) changed()
    }).catch((reason: Error) => { set(setErrors, reason.message); return 0 }).finally(() => { busy.current.delete(email); set(setProgress); changed() })
    busy.current.set(email, work)
    return work
  }, [changed])
  const names = mail?.boxes.filter((b) => !b.ended).map((b) => b.email).join('\n') ?? ''
  useEffect(() => { for (const b of mail?.boxes ?? []) if (isStale(b)) void read(b.email) }, [names])
  useEffect(() => {
    if (!names) return
    const timer = setInterval(() => { if (!document.hidden) for (const email of names.split('\n')) void read(email) }, EVERY)
    return () => clearInterval(timer)
  }, [names, read])
  return useMemo(() => ({ progress, errors, read }), [progress, errors, read])
}

const CAME_BACK: Record<string, string> = {
  refused: 'Gmail was not connected, because reading mails was not allowed on Google\'s page. Tick the box for Gmail there and try again.',
  late: 'That sign-in took too long or was already used. Try again.', failed: 'Google did not accept the sign-in. Try again. If it fails again, the key may have been deleted at Google: press Connect Gmail, then Change the key.',
}

/** One connected mailbox. */
function Mailbox({ box }: { box: MailBox }) {
  const { open, say } = useLedger(), mail = useContext(MailContext)
  const act = useAct()
  const progress = mail.progress[box.email], error = mail.errors[box.email]
  const last = box.ended ? 'Google has ended the connection' : box.readAt ? `Read ${new Date(box.readAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}` : 'Not read yet'
  return (
    <li>
      <Sticker icon="mail" />
      <p><b>{box.email}</b><small role="status">{progress ?? last}</small></p>
      <div className="head-tools">
        <button aria-label={`Disconnect ${box.email}`} onClick={async () => { const { told } = await api<{ told: boolean }>('gmail', 'DELETE', { email: box.email }); await act(async () => {}, told ? 'Gmail disconnected' : 'Disconnected here. Google could not be told, so remove Bahi in your Google account too') }}>Disconnect</button>
        {box.ended ? <button className="primary" onClick={() => open(<ConnectGmail />)}>Connect again</button> : <button disabled={progress !== undefined} onClick={async () => { const found = await mail.read(box.email); say(found ? `${found} new from your mail` : 'Nothing new in your mail') }}>Read now</button>}
      </div>
      {error && <Problem text={error} />}
    </li>
  )
}

/** Every connected mailbox, and the way to connect one more, in the settings. */
export function MailSettings({ cameBack }: { cameBack: string | null }) {
  const { setup: { mail, waiting }, open } = useLedger()
  const act = useAct()
  const [error] = useState(cameBack && CAME_BACK[cameBack])
  useEffect(() => { if (cameBack) history.replaceState(null, '', '#/settings') }, [cameBack])
  const none = mail.boxes.length === 0
  return (
    <section className="block paper mailbox" aria-label="Gmail">
      <header className="block-head"><h2>Bank mails</h2><button className={none ? 'primary' : undefined} onClick={() => open(<ConnectGmail />)}>{none ? 'Connect Gmail' : 'Add another Gmail'}</button></header>
      {none ? <p className="hint">Payments and bills that your bank mails you about come in by themselves. Connect as many Gmail accounts as you like.</p> : <>
        <ul>{mail.boxes.map((b) => <Mailbox key={b.email} box={b} />)}</ul>
        <label className="check auto"><input type="checkbox" checked={mail.auto} onChange={(e) => act(() => api('gmail/auto', 'PUT', { auto: e.target.checked }), e.target.checked ? 'New payments go in by themselves' : 'New payments wait for you under Transactions')} /> Add payments and bills by themselves when the card or account is known</label>
        <p className="hint">{waiting ? <a href="#/transactions">{waiting} to check under Transactions</a> : 'What needs a look is listed on top of Transactions.'}</p>
      </>}
      {error && <Problem text={error} />}
    </section>
  )
}

/** Offers to connect Gmail while nothing is connected, until the person says no. */
export function MailOffer() {
  const { setup, book, open } = useLedger(), key = `no-mail ${book.id}`
  const [no, setNo] = useState(() => localStorage.getItem(key) !== null)
  if (no || setup.mail.boxes.length) return null
  return (
    <aside className="mail-offer paper"><Sticker icon="mail" /><p><b>Let your bank's mails fill this in</b><small>Connect Gmail and payments and bills come in by themselves.</small></p>
      <div className="head-tools"><button onClick={() => { localStorage.setItem(key, ''); setNo(true) }}>No thanks</button><button className="primary" onClick={() => open(<ConnectGmail />)}><Mark name="mail" />Connect Gmail</button></div></aside>
  )
}

/** How many rows a list starts with, and how many more each press brings. */
const FIRST = 16, MORE = 32
const monthOf = (i: InboxItem) => (i.date ?? i.receivedOn).slice(0, 7)
/** The rows of one list, a part at a time, under a heading for each month when `months` is set. */
function Rows({ items, months, children }: { items: InboxItem[]; months?: boolean; children: (i: InboxItem) => ReactNode }) {
  const [shown, setShown] = useState(FIRST), left = items.length - shown
  const groups = months ? [...Map.groupBy(items.slice(0, shown), monthOf)] : [['', items.slice(0, shown)] as const]
  return <>
    {groups.map(([month, rows]) => <div key={month}>{month && <h4>{monthName(month)} {month.slice(0, 4)}</h4>}<ul className={months ? 'two' : undefined}>{rows.map(children)}</ul></div>)}
    {left > 0 && <p className="rest"><button onClick={() => setShown(shown + MORE)}><Mark name="down" />Show {Math.min(MORE, left)} more</button></p>}
  </>
}

/** Payments and bills found in mails, waiting for a yes or a no on top of the entries. */
export function ToCheck() {
  const { setup, version, open } = useLedger(), { progress } = useContext(MailContext)
  const [hidden, setHidden] = useState(() => localStorage.getItem('to-check') === 'hidden')
  const act = useAct()
  const { data, error } = useData<InboxItem[]>('inbox', version)
  const [picked, setPicked] = useState<Record<number, number | null>>({})
  const [chosen, setChosen] = useState('')
  const [going, setGoing] = useState<ReadonlySet<number>>(new Set())
  if (error) return <Problem text={error} />
  const reading = Object.entries(progress).map(([email, text]) => <p key={email} className="reading" role="status">{email}: {text}</p>)
  if (!data?.length) return reading.length ? <div className="to-check">{reading}</div> : null
  const categoryOf = (i: InboxItem) => (i.id in picked ? picked[i.id] : i.categoryId)
  const leave = async (items: InboxItem[], work: () => Promise<unknown>, done: string, back = false) => {
    setGoing(new Set(items.map((i) => i.id)))
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) await new Promise((r) => setTimeout(r, 220))
    await act(work, done, back ? () => void act(() => api('inbox/back', 'POST', { ids: items.map((i) => i.id) }), items.length === 1 ? 'Put back' : `${items.length} put back`) : undefined)
    setGoing(new Set())
  }
  // Ones that match an entry already in the book are only cleared, so they can come back. One that was written cannot.
  const clearing = (items: InboxItem[], again: boolean) => !again && items.every((i) => i.have !== null)
  const add = (items: InboxItem[], again = false) => leave(items, () => api('inbox/add', 'POST', { items: items.map((i) => ({ id: i.id, categoryId: categoryOf(i), again })) }), clearing(items, again) ? (items.length === 1 ? 'Cleared' : `${items.length} cleared`) : items.length === 1 ? 'Written in your book' : `${items.length} done`, clearing(items, again))
  const skip = (items: InboxItem[]) => leave(items, () => api('inbox/skip', 'POST', { ids: items.map((i) => i.id) }), items.length === 1 ? 'Skipped' : `${items.length} skipped`, true)

  const found = data.filter((i) => i.kind !== 'unread')
  const fresh = found.filter((i) => i.accountId !== null && i.have === null), same = found.filter((i) => i.accountId !== null && i.have !== null)
  const unknown = [...Map.groupBy(found.filter((i) => i.accountId === null), (i) => i.last4 ?? '')], unread = data.filter((i) => i.kind === 'unread')
  const papers = unread.filter((i) => /statement/i.test(i.subject)), other = unread.filter((i) => !papers.includes(i))
  const tabs = ([['new', 'New', found.length - same.length], ['same', 'In your book', same.length], ['papers', 'Statements', papers.length], ['other', 'Other mails', other.length]] as const).filter(([, , n]) => n > 0)
  const tab = tabs.find(([id]) => id === chosen)?.[0] ?? tabs[0][0]
  const accounts = [...Map.groupBy(fresh, (i) => i.accountId!)]
  const nameOf = (id: number) => setup.accounts.find((a) => a.id === id)?.name ?? ''
  const row = (i: InboxItem, actions: ReactNode) => {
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
  const openPdf = (i: InboxItem) => i.attached && <button onClick={() => open(<ImportStatement mail={i} />)}><Mark name="file" />Open its PDF</button>
  const mailRow = (i: InboxItem) => <li key={i.id} className={going.has(i.id) ? 'going' : undefined}><Sticker icon="mail" /><span className="who"><b>{i.subject}</b><small>{day(i.receivedOn, setup.today)}, from {i.sender}</small></span>{i.attached && <span className="inbox-actions">{openPdf(i)}</span>}</li>
  const clear = (items: InboxItem[], how: (items: InboxItem[]) => void) => <button className="primary" onClick={() => how(items)}><Mark name="clear" />Clear {items.length === 1 ? 'it' : `all ${items.length}`}</button>
  return (
    <section className="to-check" aria-label="To check">
      <header><h2>{data.length} to check</h2><div className="head-tools">
        <button aria-expanded={!hidden} onClick={() => { localStorage.setItem('to-check', hidden ? '' : 'hidden'); setHidden(!hidden) }}>{hidden ? 'Show' : 'Hide'}</button>
        {tab === 'new' && !hidden && fresh.length > 1 && <button className="primary" onClick={() => add(fresh)}><Mark name="add" />Add all {fresh.length}</button>}
      </div></header>
      {reading}
      {!hidden && <div className="sheet inbox">
        <div className="tabs" role="group" aria-label="What to check">{tabs.map(([id, label, n]) => <button key={id} aria-pressed={id === tab} onClick={() => setChosen(id)}>{label} <span>{n}</span></button>)}</div>
        {tab === 'new' && <>
          {accounts.map(([id, items]) => (
            <section key={id}>
              <h3>{nameOf(id)}</h3>
              <Rows items={items}>{(i) => row(i, <>
                {i.kind === 'entry' && <select aria-label={`Category for ${i.who}`} value={categoryOf(i) ?? ''} onChange={(e) => setPicked({ ...picked, [i.id]: e.target.value ? Number(e.target.value) : null })}><CategoryOptions blank="Not sorted yet" /></select>}
                {openPdf(i)}<button className="quiet" onClick={() => skip([i])}><Mark name="skip" />Skip</button><button onClick={() => add([i])}><Mark name="add" />Add</button>
              </>)}</Rows>
            </section>
          ))}
          {unknown.map(([last4, items]) => (
            <section key={last4} aria-label={last4 ? `Ending ${last4}` : 'No card or account named'}>
              <h3>{last4 ? `Ending ${last4}, not in your book yet` : 'No card or account named'}</h3>
              {last4 && <div className="which"><label>Which one is it? <select value="" onChange={(e) => act(() => api('inbox/account', 'POST', { last4, accountId: Number(e.target.value) }), 'Remembered for the next mails too')}>
                <option value="">Choose</option>{setup.accounts.filter((a) => !a.closed && a.kind !== 'cash').map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
                <button onClick={() => open(<EditAccount start="card" last4={last4} />)}><Mark name="add" />Add a new card</button></div>}
              <Rows items={items}>{(i) => row(i, <button className="quiet" onClick={() => skip([i])}><Mark name="skip" />Skip</button>)}</Rows>
            </section>
          ))}
        </>}
        {tab === 'same' && <section key="same">
          <div className="tab-head"><p className="hint">These match entries you already have. Clearing them changes nothing in your book.</p>{clear(same, add)}</div>
          <Rows items={same} months>{(i) => row(i, <button className="quiet only" aria-label="Add anyway" title="Add anyway" onClick={() => add([i], true)}><Mark name="add" /></button>)}</Rows>
        </section>}
        {tab === 'papers' && <section key="papers">
          <div className="tab-head"><p className="hint">Open a statement to check it against your book.</p>{clear(papers, skip)}</div>
          <Rows items={papers}>{mailRow}</Rows>
        </section>}
        {tab === 'other' && <section key="other">
          <div className="tab-head"><p className="hint">No payment or bill could be read in these, and many are only offers. Add what matters by hand.</p>{clear(other, skip)}</div>
          <Rows items={other}>{mailRow}</Rows>
        </section>}
      </div>}
    </section>
  )
}
