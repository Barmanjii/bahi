import type { CategoryKind } from './types.ts'

/** Every picture that web/src/icons.tsx can draw. A person can choose one for a category. */
export const ICONS = ['film', 'video', 'music', 'pizza', 'bowl', 'burger', 'cup', 'cake', 'icecream', 'gym', 'medicine', 'scissors', 'fuel', 'car', 'train', 'plane', 'bed', 'bus', 'bulb', 'signal', 'flame', 'drop', 'cloud', 'game', 'book', 'laptop', 'scooter', 'ring', 'school', 'flower', 'paw', 'gift', 'diya', 'shield', 'parcel', 'shirt', 'plate', 'basket', 'briefcase', 'refund', 'sprout', 'growth', 'bank', 'card', 'home', 'heart', 'swap', 'bell', 'suitcase', 'bags', 'receipt', 'note', 'coins', 'rupee', 'stethoscope', 'eye', 'mail'] as const
export type IconName = typeof ICONS[number]

/** Looked for in who was paid first, then in the category. The first match wins. Each one starts at the start of a word, so rent is not found in Current. */
const RULES: [string, IconName][] = [
  ['netflix|hotstar|prime video|amazon prime|cinema|movie|pvr|inox', 'film'], ['spotify|music|gaana|saavn', 'music'], ['youtube', 'video'],
  ['pizza', 'pizza'], ['biryani|thali|curry', 'bowl'], ['dosa|idli', 'bowl'], ['momo|dumpling', 'bowl'], ['burger', 'burger'], ['chai|tea\\b|coffee|cafe|starbucks', 'cup'], ['bake|cake|sweet|mithai', 'cake'], ['ice ?cream|gelato', 'icecream'],
  ['gym|fitness|cult\\b|yoga', 'gym'], ['pharma|medic|chemist|hospital|clinic|doctor|health', 'medicine'], ['salon|spa\\b|beauty|barber', 'scissors'],
  ['petrol|fuel|bpcl|hpcl|indian ?oil|pump\\b', 'fuel'], ['uber|ola\\b|rapido|taxi|cab\\b', 'car'], ['irctc|trains?\\b|metro|rail', 'train'], ['flight|indigo|air india|makemytrip|airport', 'plane'], ['hotel|oyo|airbnb', 'bed'], ['bus\\b', 'bus'],
  ['electric|power|bescom', 'bulb'], ['broadband|airtel|jio\\b|wi-?fi|phone|mobile|recharge', 'signal'], ['gas\\b|cylinder', 'flame'], ['water', 'drop'],
  ['chatgpt|claude|openai|github|google|icloud|cloud', 'cloud'], ['gam(?:e|es|ing)\\b|steam\\b|playstation|xbox', 'game'], ['books?\\b|kindle|stationer|paper', 'book'],
  ['laptop|computer', 'laptop'], ['bike|scooter|car\\b|vehicle', 'scooter'], ['wedding|marriage', 'ring'],
  ['bank fee|bank charge', 'bank'], ['school|college|course|tuition|education|fees\\b', 'school'], ['flower|garland|nursery|plant', 'flower'], ['pet\\b|vet\\b|dog\\b|cat\\b', 'paw'], ['gift', 'gift'], ['donat|temple|charity', 'diya'], ['insur|policy|premium', 'shield'],
  ['amazon|flipkart', 'parcel'], ['myntra|ajio|cloth|fashion', 'shirt'], ['zomato|swiggy|eating|restaurant|food|lunch|dinner', 'plate'],
  ['groc|kirana|basket|bigbasket|mart\\b|zepto|blinkit|instamart', 'basket'], ['salary|wages|payroll', 'briefcase'], ['refund|cashback', 'refund'], ['interest|dividend', 'sprout'], ['sip\\b|fund|invest|zerodha|groww|stock', 'growth'], ['emi\\b|loan', 'bank'], ['card bill|cred\\b|payment received', 'card'],
  ['rent\\b|homes?\\b|house', 'home'], ['family|ma\\b|pa\\b', 'heart'], ['transfer|moved', 'swap'], ['subscription', 'bell'], ['travel|trip', 'suitcase'], ['shop', 'bags'], ['sales?\\b|order', 'receipt'], ['cash|atm', 'note'],
]
const FINDERS = RULES.map(([words, icon]) => [new RegExp(`\\b(?:${words})`, 'i'), icon] as const)
/** Categories that the starting books have, for what a picture stands for. */
const LIKELY: [IconName[], string[]][] = [
  [['pizza', 'bowl', 'burger', 'cup', 'cake', 'icecream', 'plate'], ['Eating out', 'Food']], [['basket'], ['Groceries']], [['fuel', 'car', 'train', 'plane', 'bus', 'bed'], ['Fuel and travel', 'Delivery and travel', 'Travel']],
  [['bulb', 'drop', 'flame'], ['Phone and utilities', 'Electricity and water', 'Electricity']], [['signal'], ['Phone and utilities', 'Phone and internet', 'Phone']],
  [['film', 'music', 'video', 'cloud', 'game'], ['Subscriptions']], [['parcel', 'shirt', 'bags'], ['Shopping']], [['medicine', 'gym'], ['Health']], [['shield'], ['Insurance']], [['briefcase'], ['Salary']], [['bank'], ['Loan repayments']], [['growth'], ['Investments', 'Savings']],
]
/** The name of a likely category for a shop that was never sorted before, out of the ones the book has. */
export function guessCategory(who: string, names: string[]): string | null {
  const icon = FINDERS.find(([pattern]) => pattern.test(who))?.[1]
  return (icon && LIKELY.find(([all]) => all.includes(icon))?.[1].find((n) => names.includes(n))) ?? null
}
const KINDS: Record<CategoryKind, IconName> = { income: 'coins', spend: 'rupee', loan: 'bank', invest: 'growth', moved: 'swap' }

/** The picture for an entry: the one a person chose for its category, or else from who was paid, then the category's name, then how it counts. */
export function iconFor(who: string, category: { name: string; kind: CategoryKind | null; icon?: IconName | null } | null | undefined, amount: number): IconName {
  if (category?.icon) return category.icon
  for (const text of [who, category?.name ?? '']) for (const [pattern, icon] of FINDERS) if (text && pattern.test(text)) return icon
  return KINDS[category?.kind ?? (amount > 0 ? 'income' : 'spend')]
}
