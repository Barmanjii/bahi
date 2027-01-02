import { daysBetween } from './dates.ts'
import type { AppRow, CategoryKind, DueGroup, Planned } from './types.ts'

/** The groups of repeating charges: apps and memberships, bills you live by, and money put away. */
export const GROUPS = { subscription: 'Subscription', bill: 'Bill', sip: 'SIP' } as const
export type Group = keyof typeof GROUPS
/** What each built-in group is called until a person renames it. Card bills, loans and insurance are only on the month page. */
export const TITLES: Record<DueGroup, string> = { card: 'Card bills', loan: 'Loans', sip: 'SIPs', bill: 'Rent and bills', subscription: 'Subscriptions', policy: 'Insurance' }

const APPS = /\b(?:netflix|spotify|hotstar|jiohotstar|youtube|prime|google|apple|icloud|chatgpt|openai|claude|github|audible|kindle|notion|canva|adobe|microsoft|linkedin|swiggy|zomato|gym|cult|fitness|club|membership|subscription)/i
const SIPS = /\b(?:sip|mutual|fund|savings?|investments?|zerodha|groww|kuvera|ppf|nps)\b/i

/** A first guess at the group of a repeating charge. A person can move it to another. */
export function guessGroup(merchant: string, category: string | null, kind: CategoryKind | null): Group {
  if (kind === 'invest' || SIPS.test(merchant)) return 'sip'
  return APPS.test(merchant) || APPS.test(category ?? '') ? 'subscription' : 'bill'
}

/** What repeating charges come to in a month, with weekly and yearly ones spread out. */
export const aMonth = (rows: Pick<AppRow, 'every' | 'usual'>[]) =>
  rows.reduce((s, a) => s + (a.every === 'month' ? a.usual : a.every === 'year' ? a.usual / 12 : (a.usual * 52) / 12), 0)

/** The repeating charges that are not also a planned payment. The same payment can be added by hand and found in statements, and it counts once. */
export function notPlanned<T extends Pick<AppRow, 'usual' | 'accountId' | 'next'>>(found: T[], planned: Planned[]): T[] {
  const left = [...planned]
  return found.filter((a) => {
    const at = left.findIndex((p) => p.dueOn && p.amount === a.usual && (p.accountId === null || p.accountId === a.accountId) && Math.abs(daysBetween(p.dueOn, a.next)) <= 5)
    if (at >= 0) left.splice(at, 1)
    return at < 0
  })
}
