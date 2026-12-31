import type { CategoryKind } from './types.ts'

/** Looked for in who was paid first, then in the category. The first match wins. Each one starts at the start of a word, so rent is not found in Current. */
const RULES: [string, string][] = [
  ['netflix|hotstar|prime video|amazon prime|cinema|movie|pvr|inox', '🍿'], ['spotify|music|gaana|saavn', '🎧'], ['youtube', '📺'],
  ['pizza', '🍕'], ['biryani|thali|curry', '🍛'], ['dosa|idli', '🥞'], ['momo|dumpling', '🥟'], ['burger', '🍔'], ['chai|tea\\b|coffee|cafe|starbucks', '☕'], ['bake|cake|sweet|mithai', '🍰'], ['ice ?cream|gelato', '🍦'],
  ['gym|fitness|cult\\b|yoga', '💪'], ['pharma|medic|chemist|hospital|clinic|doctor|health', '💊'], ['salon|spa\\b|beauty|barber', '💇'],
  ['petrol|fuel|bpcl|hpcl|indian ?oil|pump\\b', '⛽'], ['uber|ola\\b|rapido|taxi|cab\\b', '🚕'], ['irctc|trains?\\b|metro|rail', '🚆'], ['flight|indigo|air india|makemytrip|airport', '✈️'], ['hotel|oyo|airbnb', '🏨'], ['bus\\b', '🚌'],
  ['electric|power|bescom', '💡'], ['broadband|airtel|jio\\b|wi-?fi|phone|mobile|recharge', '📶'], ['gas\\b|cylinder', '🔥'], ['water', '💧'],
  ['chatgpt|claude|openai|github|google|icloud|cloud', '☁️'], ['gam(?:e|es|ing)\\b|steam\\b|playstation|xbox', '🎮'], ['books?\\b|kindle|stationer|paper', '📚'],
  ['laptop|computer', '💻'], ['bike|scooter|car\\b|vehicle', '🛵'], ['wedding|marriage', '💍'],
  ['school|college|course|tuition|education|fees\\b', '🎓'], ['flower|garland|nursery|plant', '🌼'], ['pet\\b|vet\\b|dog\\b|cat\\b', '🐾'], ['gift', '🎁'], ['donat|temple|charity', '🙏'], ['insur|policy|premium', '🛡️'],
  ['amazon|flipkart', '📦'], ['myntra|ajio|cloth|fashion', '👕'], ['zomato|swiggy|eating|restaurant|food|lunch|dinner', '🍽️'],
  ['groc|kirana|basket|bigbasket|mart\\b|zepto|blinkit|instamart', '🛒'], ['salary|wages|payroll', '💼'], ['refund|cashback', '↩️'], ['interest|dividend', '🌱'], ['sip\\b|fund|invest|zerodha|groww|stock', '📈'], ['emi\\b|loan', '🏦'], ['card bill|cred\\b|payment received', '💳'],
  ['rent\\b|homes?\\b|house', '🏠'], ['family|ma\\b|pa\\b', '💛'], ['transfer|moved', '🔁'], ['subscription', '🔔'], ['travel|trip', '🧳'], ['shop', '🛍️'], ['sales?\\b|order', '🧾'], ['cash|atm', '💵'],
]
const FINDERS = RULES.map(([words, emoji]) => [new RegExp(`\\b(?:${words})`, 'i'), emoji] as const)
/** Categories that the starting books have, for what a picture stands for. */
const LIKELY: [string, string[]][] = [
  ['🍕🍛🥞🥟🍔☕🍰🍦🍽️', ['Eating out', 'Food']], ['🛒', ['Groceries']], ['⛽🚕🚆✈️🚌🏨', ['Fuel and travel', 'Delivery and travel', 'Travel']],
  ['💡💧🔥', ['Phone and utilities', 'Electricity and water', 'Electricity']], ['📶', ['Phone and utilities', 'Phone and internet', 'Phone']],
  ['🍿🎧📺☁️🎮', ['Subscriptions']], ['📦👕🛍️', ['Shopping']], ['💊💪', ['Health']], ['🛡️', ['Insurance']], ['💼', ['Salary']], ['🏦', ['Loan repayments']], ['📈', ['Investments', 'Savings']],
]
/** The name of a likely category for a shop that was never sorted before, out of the ones the book has. */
export function guessCategory(who: string, names: string[]): string | null {
  const emoji = FINDERS.find(([pattern]) => pattern.test(who))?.[1]
  return (emoji && LIKELY.find(([all]) => all.includes(emoji))?.[1].find((n) => names.includes(n))) ?? null
}
const KINDS: Record<CategoryKind, string> = { income: '💰', spend: '💸', loan: '🏦', invest: '📈', moved: '🔁' }

/** A small picture for an entry, from who was paid, then its category, then how it counts. */
export function emojiFor(who: string, category: string | null, kind: CategoryKind | null, amount: number): string {
  for (const text of [who, category ?? '']) for (const [pattern, emoji] of FINDERS) if (text && pattern.test(text)) return emoji
  return KINDS[kind ?? (amount > 0 ? 'income' : 'spend')]
}
