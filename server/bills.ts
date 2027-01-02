import type { DatabaseSync } from 'node:sqlite'
import { daysBetween } from '../shared/dates.ts'
import type { Bill } from '../shared/types.ts'
import * as views from './views.ts'

/** Gives a function that finds the card bill a payment from a bank account pays, by its exact amount. Each bill is given once. One marked as paid by hand around that day counts too. `sorted` is the category its payee usually has: a shop is never paying a bill. */
export function billFinder(db: DatabaseSync) {
  const cards = new Set(views.accounts(db).filter((a) => a.kind === 'card').map((a) => a.id)), left = views.bills(db).reverse()
  const moved = db.prepare("SELECT id FROM categories WHERE name = 'Card bills'").get()?.id
  return (account: number, date: string, amount: number, sorted: number | null): Bill | null => {
    if (amount >= 0 || cards.has(account) || (sorted !== null && sorted !== moved)) return null
    const at = left.findIndex((b) => (b.paidOn === null
      ? b.total - b.paid === -amount && date >= (b.statementDate ?? '') && daysBetween(date, b.dueDate) <= 60 && daysBetween(b.dueDate, date) <= 30
      : b.marked && b.total === -amount && Math.abs(daysBetween(b.paidOn, date)) <= 5))
    return at < 0 ? null : left.splice(at, 1)[0]
  }
}

/** Marks a bill as paid on the day its payment left the bank, unless it already is. */
export function closeBill(db: DatabaseSync, id: number, date: string) {
  db.prepare('UPDATE bills SET paid_on = ? WHERE id = ? AND paid_on IS NULL').run(date, id)
}
