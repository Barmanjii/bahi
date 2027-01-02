import { useState } from 'react'
import { iconFor } from '../../shared/icons.ts'
import { closeEarly, loanStatus, payExtra } from '../../shared/loan.ts'
import type { Loan } from '../../shared/types.ts'
import { AddPayment, EditLoan, ImportLoans, useAct } from './dialogs.tsx'
import { Sticker } from './feed.tsx'
import { api, day, monthName, rupees } from './lib.ts'
import { useStanding } from './pages.tsx'
import { LoansThread } from './thread.tsx'
import { Empty, Money, PageHead, Problem, useLedger } from './ui.tsx'

/** What it takes to be done with a loan now, and whether that is worth it. */
function CloseEarly({ loan }: { loan: Loan & { emi: number } }) {
  const { setup } = useLedger()
  const c = closeEarly(loan, loan.payments, setup.today)
  if (!c) return null
  const on = day(c.on, setup.today)
  // RBI, for loans to people that are not for business, approved from this date on.
  const free = loan.rateType === 'floating' && loan.firstDue >= '2026-01-01' && loan.closeFee !== 0
  return (
    <details className="close-early">
      <summary>{c.wait ? `Close it on ${on}` : 'Close it today'} for <b>{rupees(c.total)}</b></summary>
      {c.wait && <p>Your lender asks for {loan.closeAfter} EMIs first, so {on} is the earliest.</p>}
      <dl className="sum">
        <div><dt>Left to repay</dt><dd><Money paise={c.left} /></dd></div>
        {loan.rate > 0 && <div><dt>Interest since the last EMI</dt><dd><Money paise={c.interest} /></dd></div>}
        <div><dt>Charge for closing early{loan.closeFee ? `, ${loan.closeFee}%` : ''}</dt><dd>{loan.closeFee === null ? 'Not known' : loan.closeFee ? <Money paise={c.fee} /> : 'None'}</dd></div>
      </dl>
      <p>{loan.rate === 0 ? 'This loan has no interest, so closing it early saves nothing.'
        : c.saves > 0 ? <>You would save about <b>{rupees(c.saves)}</b>{loan.closeFee === null ? ', before any charge. Your loan letter says what it is.' : ', after the charge.'}</>
          : <>The charge is <b>{rupees(-c.saves)} more</b> than the interest you would save, so it is cheaper to carry on.</>}</p>
      {free && <p className="hint">RBI does not allow this charge on a floating rate loan to a person, when it is not for business and was approved from 1 January 2026. Check the date on your loan letter. <a href="https://www.rbi.org.in/Scripts/NotificationUser.aspx?Id=12878" target="_blank" rel="noreferrer">Read the rule</a></p>}
      <p className="hint">An estimate. Ask your lender for the exact amount before you pay.</p>
    </details>
  )
}

/** One loan: what is left, when it ends, what it was for and what ending it sooner takes. */
function LoanCard({ loan }: { loan: Loan }) {
  const { setup, open } = useLedger()
  const act = useAct()
  const [extra, setExtra] = useState(1000)
  const [sure, setSure] = useState(false)
  const repaid = loan.payments.reduce((s, p) => s + p.amount, 0)
  const terms = loan.emi ? { ...loan, emi: loan.emi } : null
  const s = terms && loanStatus(terms, loan.payments, setup.today)
  const left = s ? s.outstanding : loan.principal - repaid
  const plan = terms && s && s.instalmentsLeft > 1 && loan.rate > 0 ? payExtra(terms, loan.payments, setup.today, extra * 100) : null
  const done = Math.min(100, Math.max(0, (1 - left / loan.principal) * 100))
  const total = s ? s.instalmentsPaid + s.instalmentsLeft : 0
  return (
    <article className="loan">
      <header>
        <Sticker icon={iconFor(loan.why ?? loan.name, { name: loan.name, kind: 'loan' }, -1)} />
        <div><h2>{loan.name}</h2>{loan.why && <p>{loan.why}</p>}</div>
        <span>{loan.direction === 'lent' ? 'You lent' : loan.rate ? `${loan.rate}% a year${loan.rateType ? `, ${loan.rateType}` : ''}` : 'No interest'}</span>
      </header>
      <p className="loan-left"><Money paise={left} /> <span>{left <= 0 ? 'Cleared' : loan.direction === 'lent' ? `still to come back, of ${rupees(loan.principal)}` : `left of ${rupees(loan.principal)}`}</span></p>
      {total > 0 && total <= 84
        ? <div className="ticks" role="img" aria-label={`${s!.instalmentsPaid} of ${total} instalments paid`}>{Array.from({ length: total }, (_, i) => <i key={i} className={i < s!.instalmentsPaid ? 'paid' : ''} />)}</div>
        : <div className="bar big"><i style={{ width: `${done}%` }} /></div>}
      {s?.neverEnds && <Problem text="This EMI does not cover the interest, so the loan never ends. Check the numbers." />}
      {s && !s.neverEnds && (
        <dl className="facts">
          <div><dt>EMI</dt><dd><Money paise={loan.emi!} /></dd></div>
          <div><dt>Next</dt><dd>{s.next ? day(s.next.date, setup.today) : 'None'}</dd></div>
          <div><dt>Paid</dt><dd>{s.instalmentsPaid} of {total}</dd></div>
          <div><dt>Ends</dt><dd>{s.endsOn ? `${monthName(s.endsOn.slice(0, 7))} ${s.endsOn.slice(0, 4)}` : ''}</dd></div>
          {loan.rate > 0 && <><div><dt>Interest so far</dt><dd><Money paise={s.paidInterest} /></dd></div><div><dt>Interest to come</dt><dd><Money paise={s.interestLeft} /></dd></div></>}
        </dl>
      )}
      {terms && loan.direction === 'borrowed' && <CloseEarly loan={terms} />}
      {loan.terms && <details><summary>What was agreed</summary><p className="agreed">{loan.terms}</p></details>}
      {plan && (
        <div className="extra">
          <label>Pay extra each month <b>{rupees(extra * 100)}</b><input type="range" min={500} max={Math.max(5000, Math.ceil(loan.emi! / 50000) * 500)} step={500} value={extra} onChange={(e) => setExtra(Number(e.target.value))} /></label>
          <p>Ends <b>{plan.monthsSaved} {plan.monthsSaved === 1 ? 'month' : 'months'} sooner</b> and saves <b>{rupees(plan.interestSaved)}</b> in interest, before any charge your bank takes for early payment.</p>
        </div>
      )}
      {loan.payments.length > 0 && <details><summary>{loan.direction === 'lent' ? 'Money returned' : terms ? 'Extra payments' : 'Payments'} ({rupees(repaid)})</summary><ul className="simple">{loan.payments.map((p) => <li key={p.id}><span>{day(p.date, setup.today)}</span><Money paise={p.amount} /><button className="link" onClick={() => act(() => api(`loan_payments/${p.id}`, 'DELETE'), 'Payment removed')}>Remove</button></li>)}</ul></details>}
      <p className="row-actions">
        <button onClick={() => open(<AddPayment loanId={loan.id} title={loan.direction === 'lent' ? 'Money returned' : terms ? 'Extra payment' : 'Payment'} />)}>{loan.direction === 'lent' ? 'Add money returned' : terms ? 'Add extra payment' : 'Add payment'}</button>
        <button onClick={() => open(<EditLoan loan={loan} />)}>Edit</button>
        {sure ? <button className="danger" onClick={() => act(() => api(`loans/${loan.id}`, 'DELETE'), 'Loan deleted')}>Yes, delete this loan</button> : <button className="danger" onClick={() => setSure(true)}>Delete</button>}
      </p>
    </article>
  )
}

export function LoansPage() {
  const { setup, open } = useLedger()
  const { loans } = useStanding()
  const owed = setup.loans.filter((l) => l.direction === 'borrowed'), lent = setup.loans.filter((l) => l.direction === 'lent')
  return (
    <>
      <PageHead title="Loans" tools={<div className="head-tools"><button onClick={() => open(<ImportLoans />)}>Load a file</button><button className="primary" onClick={() => open(<EditLoan />)}>Add a loan</button></div>} label="Left to repay" figure={owed.length ? loans : null}
        facts={owed.length ? [['Every month', rupees(owed.reduce((s, l) => s + (l.emi && loanStatus({ ...l, emi: l.emi }, l.payments, setup.today).instalmentsLeft ? l.emi : 0), 0))]] : []}>
        {owed.length > 0 && <LoansThread loans={owed} />}
      </PageHead>
      {setup.loans.length === 0 && <Empty title="No loans added"><p>Add bank loans, EMIs, and money borrowed from or lent to friends. You will see what is left, when it ends, and what paying extra saves.</p></Empty>}
      {owed.length > 0 && <section className="block"><h2>You owe</h2><div className="loans">{owed.map((l) => <LoanCard key={l.id} loan={l} />)}</div><p className="hint">Every EMI due up to today is taken as paid.</p></section>}
      {lent.length > 0 && <section className="block"><h2>Owed to you</h2><div className="loans">{lent.map((l) => <LoanCard key={l.id} loan={l} />)}</div></section>}
    </>
  )
}
