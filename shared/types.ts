import type { IconName } from './icons.ts'
import type { Group } from './repeating.ts'
/** Shapes passed between the server and the web app. Money is always paise. */

export type AccountKind = 'bank' | 'card' | 'cash'
/**
 * How a category counts. `moved` is money that only changed pockets: own
 * transfers, card bills, money lent. It never counts as income or spending.
 */
export type CategoryKind = 'income' | 'spend' | 'loan' | 'invest' | 'moved'

export interface Account {
  id: number; name: string; kind: AccountKind; last4: string | null
  creditLimit: number | null; openingBalance: number | null; closed: boolean
  /** Null when no opening balance was given, rather than a wrong number. */
  balance: number | null
  count: number; first: string | null; lastDate: string | null
  sinceBill: number | null
}
export interface Category {
  id: number; name: string; kind: CategoryKind; monthlyLimit: number | null; count: number
  /** Income that comes in the last week of a month and is meant for the next one. */
  early: boolean
  /** The picture a person chose. Without one it is picked from names. */
  icon: IconName | null
}
export interface Transaction {
  id: number; accountId: number; date: string; description: string; merchant: string
  amount: number; categoryId: number | null; note: string | null
  /** Typed in by hand, so its date and amount may be corrected. */
  manual: boolean
}
export interface Bill { id: number; accountId: number; statementDate: string | null; dueDate: string; total: number; minimum: number | null
  /** Marked by hand, or worked out once the card's loaded payments cover the bill. */
  paidOn: string | null; marked: boolean
  /** What the card's statement shows as paid towards this bill so far. */
  paid: number
}
/** The entries behind one card bill, or behind what is not billed yet. */
export interface BilledView { from: string; to: string; total: number; categories: { name: string; total: number }[]; rows: Transaction[] }
/** What a card costs and gives, over the card year that today falls in. */
export interface CardFacts {
  accountId: number; fee: number; feeOn: string | null
  /** Spending in a card year that skips the next fee. */
  waiver: number | null
  /** Percent of spending that comes back as cash or points. */
  back: number | null
  from: string; to: string; spent: number
  points: { id: number; side: 'good' | 'bad'; text: string; perYear: number | null; used: number }[]
}
export interface Policy {
  id: number; kind: 'vehicle' | 'health' | 'life' | 'other'; name: string
  /** The vehicle or the people it covers. */
  covers: string | null
  insurer: string | null; number: string | null; helpline: string | null; note: string | null
  cover: number | null; premium: number; every: PolicyEvery
  /** When the next premium or renewal is due. Null once everything is paid. */
  dueOn: string | null
  endsOn: string | null; accountId: number | null
  /** Who it is for. A policy added before this was asked counts as mine. */
  whose: Whose; nominee: string | null
}
/** A payment the person knows is coming, such as rent or a SIP. */
export interface Planned {
  id: number; name: string; group: Group; label: string; amount: number; every: PolicyEvery; accountId: number | null
  /** The next one that is not paid yet. Null once there are no more. */
  dueOn: string | null
  endsOn: string | null; note: string | null
}
export type Whose = 'mine' | 'family' | 'both'
export type PolicyEvery = 'month' | 'quarter' | 'half' | 'year' | 'once'
/** Something found in a mail from a bank, waiting to be added or skipped. */
export interface InboxItem {
  id: number; kind: 'entry' | 'bill' | 'unread'; sender: string; subject: string; receivedOn: string
  last4: string | null; accountId: number | null; date: string | null; who: string | null; description: string | null
  /** The payment, or the total of a bill. */
  amount: number | null
  minimum: number | null; dueOn: string | null; categoryId: number | null
  /** The entry or bill already in the book that this looks the same as. */
  have: number | null
  /** The card bill that this payment pays, found by its exact amount. */
  pays: { id: number; card: string } | null
  /** True when Google checked that the mail came from the bank. */
  proven: boolean
  /** True for a mail in Gmail that can have its statement attached. */
  attached: boolean
}
/** One mailbox that a book reads. `ended` means Google wants the person to connect it again. */
export interface MailBox { email: string; readAt: number | null; ended: boolean }
/** Every mailbox that a book reads. */
export interface Mailboxes { boxes: MailBox[]
  /** True when what the mails say goes into the book without asking. */
  auto: boolean
  /** True once the key file from Google was chosen for this copy of Bahi. */
  hasKey: boolean
}
export interface ImportedFile { id: number; name: string; addedOn: string; count: number }
export interface Loan {
  id: number; name: string; direction: 'borrowed' | 'lent'; principal: number; rate: number
  emi: number | null; firstDue: string; accountId: number | null
  /** What the money was for, and what was agreed with the lender. */
  why: string | null; rateType: 'fixed' | 'floating' | null; terms: string | null
  /** Percent of what is left that the lender takes for closing early, and how many EMIs must be paid before that is allowed. */
  closeFee: number | null; closeAfter: number | null
  payments: { id: number; date: string; amount: number }[]
}
export interface Line { categoryId: number | null; name: string; total: number; count: number; limit: number | null }
/** What a payment is for, which is how the month page groups what is left to pay. */
export type DueGroup = 'card' | 'loan' | 'policy' | Group
export interface Due { date: string; name: string; amount: number; kind: 'bill' | 'loan' | 'app' | 'policy' | 'planned'; accountId: number | null; id: number | null
  group: DueGroup
  /** The name of the group it is shown in, which a person can choose. */
  label: string
  /** Lands on a card, so it is paid later as part of that card's bill. */
  onCard: boolean
}
export interface MonthView {
  month: string; income: Line[]; spend: Line[]; loan: Line[]; invest: Line[]
  moved: { name: string; in: number; out: number }[]
  uncategorised: number
  /** Card bills paid in a month that has no card purchases loaded. */
  hiddenCardSpend: number
  totals: { in: number; spend: number; loan: number; invest: number; left: number }
  /** Running total of spending for each day, this month up to today and all of the month before. */
  pace: { now: number[]; before: number[] }
  /** Money in bank and cash accounts at the end of each day, up to today. Empty when no opening balance is known. */
  bank: { balance: number; in: number; out: number; top: string | null }[]
  dues: Due[]
}
export interface YearView {
  year: string; label: string; months: { month: string; in: number; spend: number; loan: number; invest: number; hasData: boolean }[]
  categories: { name: string; categoryId: number | null; months: number[]; total: number }[]
}
export interface AppRow {
  merchant: string; accountId: number; categoryId: number | null; every: 'week' | 'month' | 'year'
  usual: number; last: string; next: string; change: number; active: boolean; paidThisYear: number
  /** Guessed from the name and category, unless a person chose it. */
  group: Group
  label: string
}
/** One way to spend less. The amounts are what was found, and the page puts them into words. */
export interface Cut {
  key: string; kind: 'subscription' | 'rise' | 'often' | 'fees'; name: string; categoryId: number | null; accountId: number | null
  /** What it would keep in a year. */
  saves: number
  /** The price of one, or what a month costs, now and before it went up. */
  now: number; before: number | null
  /** How often in a month. */
  times: number | null
  every: AppRow['every'] | null; picked: boolean
}
export interface PatternView {
  months: string[]; cuts: Cut[]
  trends: { name: string; categoryId: number | null; months: number[]; now: number; before: number | null }[]
  /** The average day, Monday first, without repeating charges and rare big ones. */
  week: number[]
  places: { merchant: string; categoryId: number | null; times: number; total: number }[]
}
export interface Setup { accounts: Account[]; categories: Category[]; bills: Bill[]; cards: CardFacts[]; policies: Policy[]; planned: Planned[]; groupNames: Record<DueGroup, string>
  /** The groups a payment can be put in: the built-in ones, then the ones a person made. */
  groups: string[]; loans: Loan[]; dues: Due[]; imports: ImportedFile[]; today: string; demo: boolean; waiting: number; mail: Mailboxes; months: string[] }
export interface ImportPreview {
  columns: string[]; mapping: Mapping; rows: { date: string; description: string; amount: number; account: string | null; category: string | null }[]
  total: number; skipped: { line: number; why: string }[]
  /** True when the file has a column of cards, not accounts. */
  cards: boolean
}
/** One line of a file of loans. `have` is true when that loan is in the book already, and `problem` says why a line cannot be used. */
export interface LoanLine {
  line: number; name: string; account: string | null; paidFrom: string | null
  principal: number | null; emi: number | null; firstDue: string | null; have: boolean; problem: string | null
}
export interface Mapping { date: number; description: number; amount: number | null; debit: number | null; credit: number | null; account: number | null; category: number | null; flip: boolean }

/** Someone with a login and books of their own. The owner can add and remove the others. */
export interface Profile { id: string; name: string; login: string; owner: boolean; email: string | null }
/** Whether this copy asks for a login, whether it can email a code to sign in with, and who is signed in. */
export interface SignedIn { on: boolean; codes: boolean; me: Profile | null }
