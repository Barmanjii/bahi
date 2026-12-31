import { addMonths, addMonthsToDate } from './dates.ts'
import type { Policy, PolicyEvery } from './types.ts'

/** Months between premiums. A single premium has none. */
export const MONTHS: Record<PolicyEvery, number> = { month: 1, quarter: 3, half: 6, year: 12, once: 0 }

/** What a policy costs in a year. A premium paid once costs nothing more. */
export const aYear = (p: { premium: number; every: PolicyEvery }) => (MONTHS[p.every] ? (p.premium * 12) / MONTHS[p.every] : 0)

/** Premiums due in each of the next twelve months, starting with this one. A late premium counts in the first. */
export function premiumsAhead(policies: Pick<Policy, 'premium' | 'every' | 'dueOn' | 'endsOn'>[], today: string): { month: string; total: number }[] {
  const months = Array.from({ length: 12 }, (_, i) => ({ month: addMonths(today.slice(0, 7), i), total: 0 }))
  for (const p of policies) {
    for (let i = 0, due = p.dueOn; due && due.slice(0, 7) <= months[11].month && (!p.endsOn || due <= p.endsOn); i++, due = MONTHS[p.every] ? addMonthsToDate(p.dueOn!, i * MONTHS[p.every]) : null) {
      const at = months.find((m) => m.month === due!.slice(0, 7)) ?? months[0]
      at.total += p.premium
    }
  }
  return months
}
