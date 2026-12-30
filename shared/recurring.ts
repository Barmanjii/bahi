import { addDays, addMonthsToDate, daysBetween } from './dates.ts'

export interface Charge { date: string; amount: number }

export interface Pattern {
  every: 'week' | 'month' | 'year'
  usual: number
  last: string
  next: string
  /** The latest amount minus the one before it, when the price has moved. */
  change: number
  active: boolean
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]

/**
 * Finds a repeating charge in one app's payments from one account. It needs a
 * steady gap and a steady amount, so weekly groceries at random prices and two
 * payments that happen to match are both left out.
 */
export function findPattern(charges: Charge[], on: string): Pattern | null {
  const byDay = new Map<string, number>()
  for (const c of charges) byDay.set(c.date, (byDay.get(c.date) ?? 0) + c.amount)
  const rows = [...byDay].map(([date, amount]) => ({ date, amount })).sort((a, b) => a.date.localeCompare(b.date))
  if (rows.length < 2) return null
  const recent = rows.slice(-6)
  const gaps = recent.slice(1).map((r, i) => daysBetween(recent[i].date, r.date))
  const gap = median(gaps)
  const every = gap >= 26 && gap <= 35 ? 'month' : gap >= 350 && gap <= 380 ? 'year' : gap >= 6 && gap <= 8 ? 'week' : null
  if (!every || recent.length < { week: 5, month: 3, year: 2 }[every]) return null
  const slack = { week: 2, month: 6, year: 20 }[every]
  if (gaps.filter((g) => Math.abs(g - gap) <= slack).length < gaps.length * 0.6) return null
  const usual = median(recent.map((r) => r.amount))
  if (recent.filter((r) => Math.abs(r.amount - usual) <= usual * 0.25).length < recent.length * 0.7) return null
  const last = rows.at(-1)!
  const next = every === 'week' ? addDays(last.date, 7) : addMonthsToDate(last.date, every === 'month' ? 1 : 12)
  return {
    every, usual, last: last.date, next,
    change: last.amount - rows.at(-2)!.amount,
    active: daysBetween(next, on) <= { week: 5, month: 15, year: 45 }[every],
  }
}
