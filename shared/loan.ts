import { addMonthsToDate, daysBetween } from './dates.ts'

/** The parts of a loan that decide its schedule. Money is in paise. */
export interface LoanTerms {
  principal: number
  /** Yearly interest in percent, 0 for money borrowed from a friend. */
  rate: number
  emi: number
  firstDue: string
}

export interface ExtraPayment { date: string; amount: number }

export interface Instalment { date: string; paid: number; interest: number; balance: number }

export interface LoanStatus {
  outstanding: number
  paidPrincipal: number
  paidInterest: number
  interestLeft: number
  instalmentsPaid: number
  instalmentsLeft: number
  next: { date: string; amount: number } | null
  endsOn: string | null
  /** True when the EMI does not even cover the interest, so the loan never ends. */
  neverEnds: boolean
}

/** The instalment that clears a loan in the given number of months. */
export function emiFor(principal: number, rate: number, months: number): number {
  const r = rate / 1200
  if (r === 0) return Math.ceil(principal / months)
  const growth = (1 + r) ** months
  return Math.round((principal * r * growth) / (growth - 1))
}

/**
 * Month by month schedule on a reducing balance, the way Indian banks work out
 * an EMI. Extra payments come straight off the principal on the next due date.
 */
export function schedule(loan: LoanTerms, extras: ExtraPayment[] = [], everyMonth?: { from: string; amount: number }): Instalment[] {
  const rows: Instalment[] = []
  const waiting = [...extras].sort((a, b) => a.date.localeCompare(b.date))
  let balance = loan.principal
  for (let i = 0; i < 600 && balance > 0; i++) {
    const date = addMonthsToDate(loan.firstDue, i)
    while (waiting.length && waiting[0].date <= date) balance -= waiting.shift()!.amount
    if (balance <= 0) break
    const interest = Math.round((balance * loan.rate) / 1200)
    const extra = everyMonth && date >= everyMonth.from ? everyMonth.amount : 0
    let paid = Math.min(loan.emi + extra, balance + interest)
    if (paid <= interest) return []
    // Banks round the EMI and put the odd rupees into the last one, not into an extra month.
    if (balance + interest - paid < loan.emi / 100) paid = balance + interest
    balance += interest - paid
    rows.push({ date, paid, interest, balance })
  }
  return balance > 0 ? [] : rows
}

/** What is left of a loan on a date, read from its schedule. */
export function leftOn(loan: LoanTerms, extras: ExtraPayment[], rows: Instalment[], on: string): number {
  const byEmi = rows.reduce((s, r) => (r.date <= on ? s + r.paid - r.interest : s), 0)
  const byExtras = extras.reduce((s, e) => (e.date <= on ? s + e.amount : s), 0)
  return Math.max(0, loan.principal - byEmi - byExtras)
}

/** Where a loan stands on a date, taking every EMI due before then as paid. */
export function loanStatus(loan: LoanTerms, extras: ExtraPayment[], on: string): LoanStatus {
  const rows = schedule(loan, extras)
  const past = rows.filter((r) => r.date <= on)
  const ahead = rows.filter((r) => r.date > on)
  const paidInterest = past.reduce((s, r) => s + r.interest, 0)
  const outstanding = leftOn(loan, extras, rows, on)
  return {
    outstanding,
    paidPrincipal: loan.principal - outstanding,
    paidInterest,
    interestLeft: ahead.reduce((s, r) => s + r.interest, 0),
    instalmentsPaid: past.length,
    instalmentsLeft: ahead.length,
    next: ahead[0] ? { date: ahead[0].date, amount: ahead[0].paid } : null,
    endsOn: rows.at(-1)?.date ?? null,
    neverEnds: rows.length === 0 && outstanding > 0,
  }
}

/** Months and interest saved by paying extra with every EMI from a date on. */
export function payExtra(loan: LoanTerms, extras: ExtraPayment[], from: string, amount: number) {
  const before = schedule(loan, extras)
  const after = schedule(loan, extras, { from, amount })
  const interest = (rows: Instalment[]) => rows.reduce((s, r) => s + r.interest, 0)
  return {
    monthsSaved: before.length - after.length,
    interestSaved: interest(before) - interest(after),
    endsOn: after.at(-1)?.date ?? null,
  }
}

/** What it takes to close a loan early, on the first day the lender allows it from a date on. */
export function closeEarly(loan: LoanTerms & { closeFee: number | null; closeAfter: number | null }, extras: ExtraPayment[], from: string) {
  const rows = schedule(loan, extras)
  const allowed = loan.closeAfter ? rows[loan.closeAfter - 1]?.date : undefined
  // Fewer EMIs in all than must be paid first, so there is nothing left to close.
  if (!rows.length || (loan.closeAfter && !allowed)) return null
  const on = allowed && allowed > from ? allowed : from
  const left = leftOn(loan, extras, rows, on), ahead = rows.filter((r) => r.date > on)
  if (left <= 0 || !ahead.length) return null
  const lastDue = rows.findLast((r) => r.date <= on)?.date ?? addMonthsToDate(loan.firstDue, -1)
  // Interest runs by the day between EMIs, and never past what the next EMI would have taken.
  const interest = Math.min(ahead[0].interest, Math.max(0, Math.round((left * loan.rate * daysBetween(lastDue, on)) / 36500)))
  const fee = Math.round((left * (loan.closeFee ?? 0)) / 100)
  return { on, wait: on !== from, left, interest, fee, total: left + interest + fee, saves: ahead.reduce((s, r) => s + r.interest, 0) - interest - fee }
}
