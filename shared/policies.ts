import type { PolicyEvery } from './types.ts'

/** Months between premiums. A single premium has none. */
export const MONTHS: Record<PolicyEvery, number> = { month: 1, quarter: 3, half: 6, year: 12, once: 0 }

/** What a policy costs in a year. A premium paid once costs nothing more. */
export const aYear = (p: { premium: number; every: PolicyEvery }) => (MONTHS[p.every] ? (p.premium * 12) / MONTHS[p.every] : 0)
