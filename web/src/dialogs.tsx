import { useEffect, useState } from 'react'
import { ICONS, iconFor } from '../../shared/icons.ts'
import { asCsv, readPdf } from '../../shared/pdf.ts'
import type { PdfStatement } from '../../shared/pdf.ts'
import type { Account, Category, ImportPreview, InboxItem, Loan, LoanLine, Mapping, Transaction } from '../../shared/types.ts'
import { Icon } from './icons.tsx'
import { api, day, go, rupees, toPaise } from './lib.ts'
import { Locked, piecesOf } from './pdf.ts'
import { AccountSelect, AmountInput, CategoryOptions, Choice, Dialog, Field, Form, KINDS, Money, Problem, idIn, money, str, useLedger } from './ui.tsx'

const SIDES = { out: 'Money out', in: 'Money in' }

export function AddEntry() {
  const { setup } = useLedger()
  const [side, setSide] = useState<'out' | 'in'>('out')
  return (
    <Dialog title="Add an entry">
      <Form action="Add entry" done="Entry added" writes={(f) => {
        const name = str(f, 'description') ?? '', amount = (side === 'out' ? -1 : 1) * (money(f, 'amount', 'The amount') ?? 0), category = setup.categories.find((c) => c.id === idIn(f, 'category'))
        return { name, amount, icon: iconFor(name, category, amount) }
      }} save={async (f) => {
        const amount = money(f, 'amount', 'The amount')
        if (amount === null || amount <= 0) throw new Error('Enter an amount more than zero.')
        await api('transactions', 'POST', { amount: side === 'out' ? -amount : amount, description: str(f, 'description'), date: str(f, 'date'), accountId: idIn(f, 'account'), categoryId: idIn(f, 'category'), note: str(f, 'note') })
      }}>
        <Choice label="Direction" options={SIDES} value={side} pick={setSide} />
        <Field label="Amount" big><AmountInput name="amount" required autoFocus /></Field>
        <Field label="What it was for"><input name="description" required maxLength={200} autoComplete="off" /></Field>
        <Field label="Date"><input type="date" name="date" defaultValue={setup.today} required /></Field>
        <Field label="Account or card"><AccountSelect name="account" /></Field>
        <Field label="Category"><select name="category"><CategoryOptions blank="Not sorted yet" /></select></Field>
        <Field label="Note, if any" wide><input name="note" maxLength={500} autoComplete="off" /></Field>
      </Form>
    </Dialog>
  )
}

export function EditEntry({ entry }: { entry: Transaction }) {
  const { setup, close } = useLedger()
  const act = useAct()
  const [everywhere, setEverywhere] = useState(false)
  const [side, setSide] = useState<'out' | 'in'>(entry.amount < 0 ? 'out' : 'in')
  const account = setup.accounts.find((a) => a.id === entry.accountId)
  return (
    <Dialog title={entry.merchant}>
      <p className="lead"><Money paise={entry.amount} exact sign /> on {day(entry.date, setup.today)}, {account?.name}</p>
      {!entry.manual && <p className="narration">{entry.description}</p>}
      <Form action="Save entry" done="Entry saved" save={(f) => {
        const amount = entry.manual ? money(f, 'amount', 'The amount') : null
        if (entry.manual && (amount === null || amount <= 0)) throw new Error('Enter an amount more than zero.')
        const fixed = amount === null ? {} : { amount: side === 'out' ? -amount : amount, date: str(f, 'date'), description: str(f, 'description'), accountId: idIn(f, 'account') }
        return api(`transactions/${entry.id}`, 'PATCH', { ...fixed, categoryId: idIn(f, 'category'), note: str(f, 'note'), everywhere })
      }}
        extra={<button type="button" className="danger" onClick={async () => { if (await act(() => api(`transactions/${entry.id}`, 'DELETE'), 'Entry deleted')) close() }}>Delete entry</button>}>
        {entry.manual && <>
          <Choice label="Direction" options={SIDES} value={side} pick={setSide} />
          <Field label="Amount" big><AmountInput name="amount" value={Math.abs(entry.amount)} required /></Field>
          <Field label="What it was for"><input name="description" defaultValue={entry.description} required maxLength={200} autoComplete="off" /></Field>
          <Field label="Date"><input type="date" name="date" defaultValue={entry.date} required /></Field>
          <Field label="Account or card" wide><AccountSelect name="account" value={entry.accountId} /></Field>
        </>}
        <Field label="Category" wide><select name="category" defaultValue={entry.categoryId ?? ''}><CategoryOptions blank="Not sorted yet" /></select></Field>
        <label className="check wide"><input type="checkbox" checked={everywhere} onChange={(e) => setEverywhere(e.target.checked)} /> Use this category for every {entry.merchant} entry, now and later</label>
        <Field label="Note" wide><input name="note" defaultValue={entry.note ?? ''} maxLength={500} autoComplete="off" /></Field>
      </Form>
    </Dialog>
  )
}

/** Runs an action and says why if it fails. */
export async function attempt(work: () => Promise<unknown>, say: (t: string) => void): Promise<boolean> {
  try { await work(); return true } catch (e) { say((e as Error).message); return false }
}

/** Does something, then refreshes the page and says it is done, or says why it failed. */
export function useAct() {
  const { changed, say } = useLedger()
  return async (work: () => Promise<unknown>, done: string) => {
    const worked = await attempt(work, say)
    if (worked) { changed(); say(done) }
    return worked
  }
}

const ACCOUNTS: Record<Account['kind'], { type: string; add: string; sample: string }> = {
  card: { type: 'Credit card', add: 'card', sample: 'Name of the card' },
  bank: { type: 'Bank account', add: 'account', sample: 'Name of the account' },
  cash: { type: 'Cash', add: 'cash', sample: 'Where you keep it' },
}

/** An account drawn as the thing it is: a card, a passbook or a note. */
export function Drawn({ kind, name, last4, foot }: { kind: Account['kind']; name: string; last4: string; foot: string }) {
  return (
    <div className="drawn" data-kind={kind} aria-hidden="true">
      <span className="drawn-kind">{ACCOUNTS[kind].type}</span>
      {kind === 'card' && <i className="chip" />}
      {kind !== 'cash' && <span className="digits"><i>••••</i><i>••••</i><i>••••</i><b>{last4.replace(/\D/g, '').padEnd(4, '•')}</b></span>}
      <strong className={name ? '' : 'sample'}>{name || ACCOUNTS[kind].sample}</strong>
      <small>{foot}</small>
    </div>
  )
}

/** Adds or changes a card, a bank account or cash, drawn above the form as it is typed. */
export function EditAccount({ account, start = 'bank', last4 = '' }: { account?: Account; start?: Account['kind']; last4?: string }) {
  const { close } = useLedger()
  const act = useAct()
  const [kind, setKind] = useState(account?.kind ?? start)
  const [sure, setSure] = useState(false)
  const [typed, setTyped] = useState({ name: account?.name ?? '', last4: account?.last4 ?? last4, amount: (account?.kind === 'card' ? account.creditLimit : account?.openingBalance) ?? null })
  const { type, add } = ACCOUNTS[kind]
  return (
    <Dialog title={account ? account.name : kind === 'cash' ? 'Add cash' : `Add a ${type.toLowerCase()}`}
      stage={<Drawn kind={kind} name={typed.name} last4={typed.last4} foot={typed.amount === null ? '' : `${kind === 'card' ? 'Limit' : 'Started with'} ${rupees(typed.amount)}`} />}>
      <Form action={account ? 'Save account' : `Add ${add}`} done={account ? 'Account saved' : `${add[0].toUpperCase()}${add.slice(1)} added`} writes={(f) => ({ name: str(f, 'name') ?? '' })}
        watch={(f) => setTyped({ name: str(f, 'name') ?? '', last4: str(f, 'last4') ?? '', amount: toPaise(str(f, kind === 'card' ? 'limit' : 'opening') ?? '') })}
        save={(f) => api(account ? `accounts/${account.id}` : 'accounts', account ? 'PUT' : 'POST', {
          name: str(f, 'name'), kind, last4: str(f, 'last4'), creditLimit: money(f, 'limit', 'The credit limit'), openingBalance: kind === 'card' ? null : money(f, 'opening', 'The opening balance'), closed: f.get('closed') === 'on',
        })} extra={account && (sure
          ? <button type="button" className="danger" onClick={async () => { if (await act(() => api(`accounts/${account.id}`, 'DELETE'), 'Account deleted')) close() }}>Yes, delete it and {account.count.toLocaleString('en-IN')} entries</button>
          : <button type="button" className="danger" onClick={() => setSure(true)}>Delete account</button>)}>
        <Choice label="Type" options={{ card: ACCOUNTS.card.type, bank: ACCOUNTS.bank.type, cash: ACCOUNTS.cash.type }} value={kind} pick={(k) => { setKind(k); setTyped({ ...typed, amount: null }) }} />
        <Field label="Name" wide><input name="name" defaultValue={account?.name} required maxLength={60} autoFocus={!account} autoComplete="off" /></Field>
        {kind !== 'cash' && <Field label="Last four digits" hint="Never the full number"><input name="last4" defaultValue={account?.last4 ?? ''} inputMode="numeric" pattern="\d{4}" maxLength={4} autoComplete="off" /></Field>}
        {kind === 'card'
          ? <Field key="limit" label="Credit limit"><AmountInput name="limit" value={account?.creditLimit} /></Field>
          : <Field key="opening" label="Balance before the first entry" hint="Leave blank if unsure"><AmountInput name="opening" value={account?.openingBalance} /></Field>}
        {account && <label className="check wide"><input type="checkbox" name="closed" defaultChecked={account.closed} /> This account is closed</label>}
      </Form>
    </Dialog>
  )
}

export function AddBill({ accountId }: { accountId?: number }) {
  return (
    <Dialog title="Add a card bill">
      <Form action="Add bill" done="Bill added" save={(f) => api('bills', 'POST', { accountId: idIn(f, 'account'), statementDate: str(f, 'statement'), dueDate: str(f, 'due'), total: money(f, 'total', 'The total'), minimum: money(f, 'minimum', 'The minimum due') })}>
        <Field label="Card" wide><AccountSelect name="account" only="card" value={accountId} /></Field>
        <Field label="Total due"><AmountInput name="total" required /></Field>
        <Field label="Minimum due"><AmountInput name="minimum" /></Field>
        <Field label="Statement date"><input type="date" name="statement" /></Field>
        <Field label="Pay by"><input type="date" name="due" required /></Field>
      </Form>
    </Dialog>
  )
}

export function EditLoan({ loan }: { loan?: Loan }) {
  const [direction, setDirection] = useState<'borrowed' | 'lent'>(loan?.direction ?? 'borrowed')
  return (
    <Dialog title={loan ? loan.name : 'Add a loan'}>
      <Form action={loan ? 'Save loan' : 'Add loan'} done={loan ? 'Loan saved' : 'Loan added'} writes={(f) => ({ name: str(f, 'name') ?? '', amount: money(f, 'principal', 'The amount') ?? 0 })} save={(f) => api(loan ? `loans/${loan.id}` : 'loans', loan ? 'PUT' : 'POST', {
        direction, name: str(f, 'name'), principal: money(f, 'principal', 'The amount'), rate: Number(str(f, 'rate') ?? 0), emi: money(f, 'emi', 'The EMI'), months: idIn(f, 'months'), firstDue: str(f, 'first'), accountId: idIn(f, 'account'),
        why: str(f, 'why'), rateType: str(f, 'rateType'), closeFee: str(f, 'closeFee'), closeAfter: idIn(f, 'closeAfter'), terms: str(f, 'terms'),
      })}>
        <Choice label="Direction" options={{ borrowed: 'I borrowed', lent: 'I lent' }} value={direction} pick={setDirection} />
        <Field label={direction === 'borrowed' ? 'Loan name or who from' : 'Who to'} wide><input name="name" defaultValue={loan?.name} required maxLength={60} autoComplete="off" /></Field>
        <Field label="Why" hint="What the money was for" wide><input name="why" defaultValue={loan?.why ?? ''} maxLength={200} autoComplete="off" /></Field>
        <Field label="Amount"><AmountInput name="principal" value={loan?.principal} required /></Field>
        <Field label={direction === 'borrowed' ? 'First EMI date' : 'Date given'} hint={direction === 'borrowed' ? 'Or the date you got the money' : undefined}><input type="date" name="first" defaultValue={loan?.firstDue} required /></Field>
        {direction === 'borrowed' && <>
          <Field label="Interest, % a year" hint="0 for friends and no cost EMIs"><input name="rate" type="number" step="0.01" min="0" max="100" defaultValue={loan?.rate ?? 0} /></Field>
          <Field label="EMI" hint="Blank works it out from the months"><AmountInput name="emi" value={loan?.emi} /></Field>
          <Field label="Number of months" hint="Only needed when the EMI is blank"><input name="months" type="number" min="1" max="600" /></Field>
          <Field label="Paid from" hint="Choose the card for a card EMI"><AccountSelect name="account" value={loan?.accountId} blank="Not set" /></Field>
          <h3 className="wide form-part">From your loan letter</h3>
          <Field label="Kind of interest"><select name="rateType" defaultValue={loan?.rateType ?? ''}><option value="">Not sure</option><option value="fixed">Fixed, never changes</option><option value="floating">Floating, moves with the market</option></select></Field>
          <Field label="Charge to close early, %" hint="Of what is left, with tax. 0 if none, blank if not sure"><input name="closeFee" type="number" step="0.01" min="0" max="100" defaultValue={loan?.closeFee ?? ''} /></Field>
          <Field label="EMIs to pay before closing" hint="Blank if you can close any time"><input name="closeAfter" type="number" min="1" max="600" defaultValue={loan?.closeAfter ?? ''} /></Field>
        </>}
        <Field label="What was agreed" hint="Part payments, late fees, the date it must be back" wide><textarea name="terms" rows={3} defaultValue={loan?.terms ?? ''} maxLength={1000} /></Field>
      </Form>
    </Dialog>
  )
}

export function AddPayment({ loanId, title }: { loanId: number; title: string }) {
  const { setup } = useLedger()
  return (
    <Dialog title={title}>
      <Form action="Save payment" done="Payment saved" writes={(f) => ({ name: title, amount: money(f, 'amount', 'The amount') ?? 0 })} save={(f) => api(`loans/${loanId}/payments`, 'POST', { date: str(f, 'date'), amount: money(f, 'amount', 'The amount') })}>
        <Field label="Amount" big><AmountInput name="amount" required autoFocus /></Field>
        <Field label="Date"><input type="date" name="date" defaultValue={setup.today} required /></Field>
      </Form>
    </Dialog>
  )
}

export function EditCategory({ category }: { category?: Category }) {
  const { setup, close } = useLedger()
  const act = useAct()
  const [into, setInto] = useState('')
  const [kind, setKind] = useState(category?.kind ?? 'spend')
  return (
    <Dialog title={category?.name ?? 'Add a category'}>
      <Form action={category ? 'Save category' : 'Add category'} done={category ? 'Category saved' : 'Category added'} save={(f) => api(category ? `categories/${category.id}` : 'categories', category ? 'PUT' : 'POST', { name: str(f, 'name'), kind, monthlyLimit: money(f, 'limit', 'The limit'), early: f.get('early') === 'on', icon: str(f, 'icon') })}>
        <Field label="Name" wide><input name="name" defaultValue={category?.name} required maxLength={60} autoComplete="off" /></Field>
        <Field label="Counts as"><select value={kind} onChange={(e) => setKind(e.target.value as Category['kind'])}>{Object.entries(KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="Monthly limit" hint="Blank for none"><AmountInput name="limit" value={category?.monthlyLimit} /></Field>
        {kind === 'income' && <label className="check wide"><input type="checkbox" name="early" defaultChecked={category?.early} /> If it comes in the last 7 days of a month, count it in the next month</label>}
        <fieldset className="icon-picker wide"><legend>Icon</legend>
          <label><input type="radio" name="icon" value="" defaultChecked={!category?.icon} /><span>Auto</span></label>
          {ICONS.map((name) => <label key={name}><input type="radio" name="icon" value={name} aria-label={name} defaultChecked={category?.icon === name} /><span title={name}><Icon name={name} /></span></label>)}
        </fieldset>
      </Form>
      {category && (
        <div className="merge">
          <label htmlFor="into">Move its {category.count.toLocaleString('en-IN')} entries to another category and remove it</label>
          <select id="into" value={into} onChange={(e) => setInto(e.target.value)}>
            <option value="">Choose a category</option>
            {setup.categories.filter((c) => c.id !== category.id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <button type="button" disabled={!into} onClick={async () => { if (await act(() => api(`categories/${category.id}/merge`, 'POST', { into: Number(into) }), 'Categories merged')) close() }}>Merge</button>
        </div>
      )}
    </Dialog>
  )
}

/** Where a CSV file is chosen or dropped. */
function DropFile({ again, what, read, fail, pdf }: { again: boolean; what: string; read: (text: string, name: string) => Promise<void>; fail: (why: string) => void; pdf?: (file: File) => Promise<void> }) {
  const choose = async (file?: File) => {
    if (!file) return
    if (pdf && /\.pdf$/i.test(file.name)) return pdf(file)
    if (!/\.(csv|txt|tsv)$/i.test(file.name)) return fail(`Only ${pdf ? 'PDF and CSV' : 'CSV'} files can be read for now. Open the file in Excel and save it as CSV.`)
    await read(await file.text(), file.name)
  }
  return (
    <label className="drop" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void choose(e.dataTransfer.files[0]) }}>
      <input type="file" accept={`.csv,.tsv,.txt${pdf ? ',.pdf' : ''}`} onChange={(e) => void choose(e.target.files?.[0])} />
      <strong>{again ? 'Choose a different file' : `Choose a ${pdf ? 'PDF or CSV' : 'CSV'} ${what}`}</strong>
      <span>or drop it here. It is read on this computer and sent nowhere.</span>
    </label>
  )
}

/** Adds many loans at once from a file, after showing what was read on each line. */
export function ImportLoans() {
  const { setup, close } = useLedger()
  const act = useAct()
  const [text, setText] = useState('')
  const [lines, setLines] = useState<LoanLine[]>([])
  const [error, setError] = useState('')
  const fresh = lines.filter((l) => !l.problem && !l.have), count = fresh.length === 1 ? '1 loan' : `${fresh.length} loans`
  return (
    <Dialog title="Load loans from a file">
      <DropFile again={lines.length > 0} what="file of loans" fail={setError} read={async (t) => {
        setError(''); setText(t); setLines([])
        await attempt(async () => setLines(await api<LoanLine[]>('import/loans', 'POST', { text: t })), setError)
      }} />
      {error && <Problem text={error} />}
      {lines.length === 0 ? <p className="hint loan-headings">One loan on each line, under the headings Name, Principal, Rate, EMI, Months, First EMI, Account and Why. Principal is the amount borrowed at the start. Give the EMI or the months, or both.</p> : <>
        <ul className="loan-lines">{lines.map((l) => (
          <li key={l.line}>
            <p><b>{l.name || `Line ${l.line}`}</b>{l.principal !== null && <Money paise={l.principal} />}</p>
            {l.problem ? <Problem text={`Line ${l.line} is left out. ${l.problem}`} /> : <small>{l.have ? 'Already in your book' : [l.emi && `EMI ${rupees(l.emi)}`, `first on ${day(l.firstDue!, setup.today)}`, l.paidFrom && `paid from ${l.paidFrom}`].filter(Boolean).join(', ')}</small>}
            {!l.problem && !l.have && l.account && !l.paidFrom && <small>{l.account} is not in your book, so no account is set. Load your statements first, or choose it later.</small>}
          </li>
        ))}</ul>
        <footer><button className="primary" disabled={!fresh.length} onClick={async () => { if (await act(() => api('import/loans', 'POST', { text, save: true }), `${count} added`)) close() }}>{fresh.length ? `Add ${count}` : 'Nothing new to add'}</button></footer>
      </>}
    </Dialog>
  )
}

type Preview = ImportPreview & { accounts: { name: string; is: string | null; kind: Account['kind'] }[]; newCategories: Pick<Category, 'name' | 'kind'>[] }

/** How sure the reading of a PDF is, and the totals to compare with the paper. */
function PdfCheck({ rows, wrong }: PdfStatement) {
  const sum = (sign: 1 | -1) => rows.reduce((s, r) => s + Math.max(0, r.amount * sign), 0)
  return (
    <div className={wrong ? 'pdf-check unsure' : 'pdf-check'}>
      <p>{wrong === 0 ? <><b>The entries agree with the running balance.</b></> : wrong ? <><b>{wrong === 1 ? '1 entry does' : `${wrong} entries do`} not agree with the running balance.</b> A line may be missing or read wrongly.</> : <><b>There is no running balance to check against.</b> Compare these totals with the statement before you add it.</>}</p>
      <p>Money out <Money paise={sum(-1)} exact />, money in <Money paise={sum(1)} exact /></p>
    </div>
  )
}

/** Load a statement: choose, check what was read, then save. */
export function ImportStatement({ mail }: { mail?: InboxItem }) {
  const { setup, changed, say, close } = useLedger()
  const [text, setText] = useState('')
  const [file, setFile] = useState('')
  const [preview, setPreview] = useState<Preview | null>(null)
  const [account, setAccount] = useState(String(mail?.accountId ?? setup.accounts[0]?.id ?? ''))
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [locked, setLocked] = useState<{ bytes: Uint8Array; name: string } | null>(null)
  const [pdf, setPdf] = useState<PdfStatement | null>(null)
  const readPdfFile = async (bytes: Uint8Array, name: string, password = '') => {
    setError(''); setPreview(null); setBusy(true)
    try {
      const pages = await piecesOf(bytes, password), found = readPdf(pages)
      setLocked(null)
      if (!pages.some((p) => p.length)) throw new Error('This PDF holds only pictures of pages, so there is no text to read. Download the statement from your bank as PDF or CSV.')
      if (!found.rows.length) throw new Error('No entries could be read from this PDF. Download the statement as CSV or Excel, or add the entries by hand.')
      const csv = asCsv(found.rows)
      setText(csv); setFile(name); setPdf(found)
      await look(csv)
    } catch (e) {
      setLocked(e instanceof Locked ? { bytes, name } : null)
      if (!(e instanceof Locked) || e.wrong) setError((e as Error).message)
    }
    setBusy(false)
  }
  // Opened from a mail, so its attachment is fetched right away.
  useEffect(() => {
    if (!mail) return
    setBusy(true)
    void attempt(async () => {
      const { name, data } = await api<{ name: string; data: string }>(`inbox/${mail.id}/pdf`)
      await readPdfFile(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)), name)
    }, setError).then(() => setBusy(false))
  }, [])
  const look = async (t: string, mapping?: Mapping) => {
    setError('')
    try { setPreview(await api<Preview>('import/preview', 'POST', { text: t, mapping })) } catch (e) { setError((e as Error).message) }
  }
  const m = preview?.mapping
  const set = (change: Partial<Mapping>) => m && look(text, { ...m, ...change })
  const column = (key: 'date' | 'description' | 'amount' | 'debit' | 'credit', label: string, optional = false) => m && (
    <Field label={label}>
      <select value={m[key] ?? ''} onChange={(e) => set({ [key]: e.target.value === '' ? null : Number(e.target.value) })}>
        {optional && <option value="">None</option>}
        {preview!.columns.map((c, i) => <option key={i} value={i}>{c || `Column ${i + 1}`}</option>)}
      </select>
    </Field>
  )
  return (
    <Dialog title="Add a statement">
      <DropFile again={preview !== null} what="statement" fail={setError} read={async (t, name) => { setLocked(null); setPdf(null); setText(t); setFile(name); await look(t) }}
        pdf={async (f) => readPdfFile(new Uint8Array(await f.arrayBuffer()), f.name)} />
      {locked && <form className="unlock" onSubmit={(e) => { e.preventDefault(); void readPdfFile(locked.bytes, locked.name, String(new FormData(e.currentTarget).get('password'))) }}>
        <Field label={`Password of ${locked.name}`} hint="The mail that came with it says what it is. It is used once on this computer and not kept."><input name="password" type="password" required autoFocus autoComplete="off" /></Field>
        <button className="primary" disabled={busy}>Open</button>
      </form>}
      {mail && busy && !preview && <p className="hint loan-headings" role="status">Getting the statement from your mail</p>}
      {error && <Problem text={error} />}
      {preview && m && <>
        <p className="lead">{preview.total.toLocaleString('en-IN')} entries found{preview.skipped.length > 0 && `, ${preview.skipped.length}${preview.skipped.length === 50 ? ' or more' : ''} lines without a date or amount left out`}.</p>
        {pdf && <PdfCheck {...pdf} />}
        <div className="fields">
          {m.account === null
            ? <Field label="Which account is this?" wide>{setup.accounts.length
              ? <select value={account} onChange={(e) => setAccount(e.target.value)}>{setup.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
              : <small>Add the account first, under Cards and accounts.</small>}</Field>
            : <ul className="wide hint file-accounts">{preview.accounts.map((a) => <li key={a.name}><b>{a.name}</b>{a.is === null ? ` will be added as a new ${a.kind === 'card' ? 'card' : 'bank account'}` : a.is.toLowerCase() === a.name.toLowerCase() ? ' is in your book' : ` goes to ${a.is}`}</li>)}</ul>}
          {!pdf && <>{column('date', 'Date')}{column('description', 'Description')}
          {column('amount', 'Amount', true)}</>}
          {m.amount === null && <>{column('debit', 'Money out', true)}{column('credit', 'Money in', true)}</>}
          <label className="check wide"><input type="checkbox" checked={m.flip} onChange={(e) => set({ flip: e.target.checked })} /> Purchases show as plus in this file, so swap the signs</label>
        </div>
        {preview.newCategories.length > 0 && <details className="new-categories"><summary>{preview.newCategories.length === 1 ? '1 new category' : `${preview.newCategories.length} new categories`} will be added</summary>
          <p className="hint">Check that card bill payments and moves between your own accounts do not count as spending. You can change this later in Settings.</p>
          <dl>{preview.newCategories.map((c) => <div key={c.name}><dt>{c.name}</dt><dd>{KINDS[c.kind]}</dd></div>)}</dl></details>}
        <div className="scroll"><table className="plain"><caption>First entries, as they will be saved</caption><tbody>
          {preview.rows.map((r, i) => <tr key={i}><td>{r.date}</td><td className="clip">{r.description}</td><td className="right"><Money paise={r.amount} exact sign /></td></tr>)}
        </tbody></table></div>
        <footer><button className="primary" disabled={busy || !preview.total || (m.account === null && !account)} onClick={async () => {
          setBusy(true)
          try {
            const r = await api<{ added: number; already: number }>('import', 'POST', { text, file, mapping: m, accountId: m.account === null ? Number(account) : null })
            if (mail?.kind === 'unread') await api('inbox/skip', 'POST', { ids: [mail.id] })
            changed(); close()
            say(`${r.added.toLocaleString('en-IN')} entries added${r.already ? `, ${r.already.toLocaleString('en-IN')} were already here` : ''}`)
            go('month')
          } catch (e) { setError((e as Error).message); setBusy(false) }
        }}>Add {preview.total === 1 ? '1 entry' : `${preview.total.toLocaleString('en-IN')} entries`}</button></footer>
      </>}
    </Dialog>
  )
}

export function DeleteEverything() {
  const { book } = useLedger()
  return (
    <Dialog title="Delete everything">
      <p>Every account, entry, bill and loan in {book.name} is removed from this computer. The empty book stays. Export a copy first if you may want it back.</p>
      <Form action="Delete everything" done="Everything was deleted" save={(f) => api('delete_everything', 'POST', { confirm: str(f, 'confirm') })}>
        <Field label="Type delete to confirm" wide><input name="confirm" autoComplete="off" autoFocus /></Field>
      </Form>
    </Dialog>
  )
}

/** Puts an exported backup back, replacing what is here now. */
export function RestoreBackup() {
  const { setup } = useLedger()
  const some = setup.accounts.length > 0
  return (
    <Dialog title="Restore a backup">
      <p>{some ? 'Everything in this book is replaced by the backup. Export a copy first if you want to keep it.' : 'Choose a file you saved earlier with Export everything.'}</p>
      <Form action={some ? 'Replace with backup' : 'Restore backup'} done="Backup restored" save={async (f) => {
        const file = f.get('file') as File
        let backup: unknown
        try { backup = JSON.parse(await file.text()) } catch { throw new Error('That file is not a backup from this app.') }
        await api('restore', 'POST', backup)
      }}>
        <Field label="Backup file" wide><input type="file" name="file" accept=".json,application/json" required /></Field>
      </Form>
    </Dialog>
  )
}

export const limitText = (spent: number, limit: number) => (spent > limit ? `${rupees(spent - limit)} over` : `${rupees(limit - spent)} left`)
