import { useState } from 'react'
import { emojiFor } from '../../shared/emoji.ts'
import type { InboxItem } from '../../shared/types.ts'
import { EditAccount, useAct } from './dialogs.tsx'
import { Sticker } from './feed.tsx'
import { api, day, useData } from './lib.ts'
import { CategoryOptions, Dialog, Empty, Field, Form, Money, PageHead, Problem, str, useLedger } from './ui.tsx'

/** Puts the text of one mail into the inbox, for people who would rather not connect their mail. */
function PasteMail() {
  return (
    <Dialog title="Paste a mail">
      <Form action="Read it" done="Found it. Check it in the inbox" save={(f) => api('inbox', 'POST', { text: str(f, 'text') })}>
        <Field label="The bank's mail" hint="Copy all of its text. Only the payment or bill found in it is kept." wide><textarea name="text" rows={8} required maxLength={20000} autoFocus /></Field>
      </Form>
    </Dialog>
  )
}

/** Payments and bills found in mails, waiting for a yes or a no. */
export function InboxPage() {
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
        <Sticker emoji={bill ? '🧾' : emojiFor(who, category?.name ?? null, category?.kind ?? null, i.amount!)} />
        <span className="who"><b>{who}</b><small>{bill ? `Due ${day(i.dueOn!, setup.today)}` : day(i.date!, setup.today)}, from {i.sender}</small></span>
        <span className={!bill && i.amount! > 0 ? 'amt plus' : 'amt'}><Money paise={i.amount!} exact sign={!bill} /></span>
        <span className="inbox-actions">{actions}</span>
      </li>
    )
  }
  return (
    <>
      <PageHead title="Inbox" tools={<div className="head-tools"><button onClick={() => open(<PasteMail />)}>Paste a mail</button>{fresh.length > 1 && <button className="primary" onClick={() => add(fresh)}>Add all {fresh.length}</button>}</div>} />
      {data.length === 0 && <Empty title="All caught up"><p>Payments and bills found in your bank's mails wait here until you add them. Paste a mail to try it.</p></Empty>}
      {accounts.map(([id, items]) => (
        <section key={id} className="sheet inbox">
          <h2>{nameOf(id)}</h2>
          <ul>{items.map((i) => row(i, <>
            {i.kind === 'entry' && <select aria-label={`Category for ${i.who}`} value={categoryOf(i) ?? ''} onChange={(e) => setPicked({ ...picked, [i.id]: e.target.value ? Number(e.target.value) : null })}><CategoryOptions blank="Not sorted yet" /></select>}
            <button onClick={() => skip([i])}>Skip</button><button className="primary" onClick={() => add([i])}>Add</button>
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
          <p className="hint">These are about money, but nothing could be taken from their text. Open them in your mail and add what matters by hand.</p>
          <ul>{unread.map((i) => <li key={i.id} className={going.has(i.id) ? 'going' : undefined}><Sticker emoji="✉️" /><span className="who"><b>{i.subject}</b><small>{day(i.receivedOn, setup.today)}, from {i.sender}</small></span></li>)}</ul>
        </section>
      )}
    </>
  )
}
