import type { AppRow, CategoryKind } from './types.ts'

/** The groups of repeating charges: apps and memberships, bills you live by, and money put away. */
export const GROUPS = { subscription: 'Subscription', bill: 'Bill', sip: 'SIP' } as const
export type Group = keyof typeof GROUPS

const APPS = /\b(?:netflix|spotify|hotstar|jiohotstar|youtube|prime|google|apple|icloud|chatgpt|openai|claude|github|audible|kindle|notion|canva|adobe|microsoft|linkedin|swiggy|zomato|gym|cult|fitness|club|membership|subscription)/i
const SIPS = /\b(?:sip|mutual|fund|zerodha|groww|kuvera|ppf|nps)\b/i

/** A first guess at the group of a repeating charge. A person can move it to another. */
export function guessGroup(merchant: string, category: string | null, kind: CategoryKind | null): Group {
  if (kind === 'invest' || SIPS.test(merchant)) return 'sip'
  return APPS.test(merchant) || APPS.test(category ?? '') ? 'subscription' : 'bill'
}

/** What repeating charges come to in a month, with weekly and yearly ones spread out. */
export const aMonth = (rows: Pick<AppRow, 'every' | 'usual'>[]) =>
  rows.reduce((s, a) => s + (a.every === 'month' ? a.usual : a.every === 'year' ? a.usual / 12 : (a.usual * 52) / 12), 0)
