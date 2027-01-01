import type { DatabaseSync } from 'node:sqlite'
import { addDays, addMonths, addMonthsToDate, daysIn, today } from '../shared/dates.ts'
import { emiFor } from '../shared/loan.ts'
import { DESIGNS } from '../shared/look.ts'
import { saveRows } from './importer.ts'
import { takeMails } from './inbox.ts'
import { Shelf } from './shelf.ts'

/** Same made up numbers every time, so screenshots and tests do not drift. */
function dice(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296
    return seed / 4294967296
  }
}

/** Fills an empty ledger with thirteen months of an invented person's money. */
export function fillDemo(db: DatabaseSync) {
  const roll = dice(7)
  const between = (a: number, b: number) => Math.round(a + roll() * (b - a))
  const now = today()
  const rows: Parameters<typeof saveRows>[1] = []
  const add = (date: string, account: string, description: string, rupees: number, category: string) => {
    if (date <= now) rows.push({ date, account, description, amount: Math.round(rupees * 100), category })
  }
  const account = db.prepare('INSERT INTO accounts (name, kind, last4, credit_limit, opening_balance) VALUES (?, ?, ?, ?, ?)')
  account.run('Neem Bank Savings', 'bank', '4821', null, 6400000)
  account.run('Salary Account', 'bank', '1190', null, 1850000)
  account.run('Marigold Rewards Card', 'card', '7702', 15000000, null)
  account.run('Highway Fuel Card', 'card', '3358', 8000000, null)
  const limit = db.prepare('UPDATE categories SET monthly_limit = ? WHERE name = ?')
  for (const [name, rupees] of [['Groceries', 6000], ['Eating out', 4000], ['Fuel and travel', 4500], ['Shopping', 4000], ['Rent', 16500], ['Phone and utilities', 2500], ['Subscriptions', 1500]] as const) limit.run(rupees * 100, name)

  const bank = 'Neem Bank Savings', pay = 'Salary Account', gold = 'Marigold Rewards Card', fuel = 'Highway Fuel Card'
  const shops = ['Fresh Basket', 'Sharma Kirana', 'Green Leaf Mart'], food = ['Dosa Corner', 'Zomato', 'Swiggy', 'Chai Point', 'Biryani House']
  for (let back = 12; back >= 0; back--) {
    const m = addMonths(now.slice(0, 7), -back)
    const day = (d: number) => `${m}-${String(Math.min(d, daysIn(m))).padStart(2, '0')}`
    add(day(1), pay, 'NEFT/BLUE KITE TECHNOLOGIES/SALARY', back > 7 ? 84000 : 92000, 'Salary')
    add(day(2), pay, 'UPI/Self transfer/to savings', -70000, 'Own transfers')
    add(day(2), bank, 'UPI/Self transfer/from salary', 70000, 'Own transfers')
    add(day(3), bank, 'UPI/Lakeview Homes/Rent', -16500, 'Rent')
    add(day(5), bank, 'ACH/LOTUS FINANCE/EMI', -emiFor(26500000, 11.9, 36) / 100, 'Loan repayments')
    add(day(7), bank, 'ACH/Index Fund SIP', -7500, 'Investments')
    add(day(8), bank, 'UPI/Airtel/Broadband', -589, 'Phone and utilities')
    add(day(14), bank, 'UPI/City Power/Bill', -between(620, 1480), 'Phone and utilities')
    add(day(9), bank, 'UPI/Ma/Home', -3500, 'Family')
    add(day(4), gold, 'NETFLIX COM MUMBAI', back > 3 ? -499 : -649, 'Subscriptions')
    add(day(11), gold, 'SPOTIFY SI MUMBAI', -119, 'Subscriptions')
    add(day(19), gold, 'GOOGLE ONE', -130, 'Subscriptions')
    add(day(22), fuel, 'CHATGPT SUBSCRIPTION', -399, 'Subscriptions')
    if (back > 5) add(day(16), gold, 'CORNER GYM', -999, 'Health')
    if (back < 4) add(day(12), gold, `LAPTOP EMI ${4 - back} OF 9`, -2666, 'Loan repayments')
    for (let d = 2; d <= daysIn(m); d += between(2, 4)) { const n = between(140, 980); add(day(d), roll() > 0.4 ? bank : gold, `UPI/${shops[between(0, 2)]}`, -n, 'Groceries') }
    for (let d = 1; d <= daysIn(m); d += between(3, 6)) { const n = between(120, 890); add(day(d), gold, food[between(0, 4)], -n, 'Eating out') }
    for (let d = 6; d <= daysIn(m); d += between(8, 12)) { const n = between(400, 1300); add(day(d), fuel, 'BPCL PUMP HIGHWAY', -n, 'Fuel and travel') }
    if (roll() > 0.35) { const n = between(700, 5200); add(day(between(10, 26)), gold, roll() > 0.5 ? 'AMAZON IN' : 'MYNTRA', -n, 'Shopping') }
    if (roll() > 0.6) add(day(between(4, 25)), bank, 'UPI/Care Pharmacy', -between(150, 900), 'Health')
    if (back === 4) add(day(20), bank, 'UPI/TRAIN AND STAY/Goa', -14200, 'Fuel and travel')
  }
  // Each bill is what the card really bought since the bill before it, and every bill but the newest is paid from the bank.
  const billed: { card: string; statement: string; due: string; total: number }[] = []
  for (const [card, days, label] of [[gold, 12, 'Marigold bill'], [fuel, 9, 'Highway bill']] as const) {
    const statement = (back: number) => addMonthsToDate(addDays(now, -days), -back)
    const bought = rows.filter((r) => r.account === card)
    for (let back = 11; back >= 0; back--) {
      const total = -bought.filter((r) => r.date > statement(back + 1) && r.date <= statement(back)).reduce((s, r) => s + r.amount, 0)
      if (!total) continue
      billed.push({ card, statement: statement(back), due: addDays(statement(back), 20), total })
      const paid = back ? total / 100 : card === gold ? 2000 : 0
      const on = addDays(statement(back), back ? 16 : 7)
      if (!paid) continue
      add(on, bank, `UPI/CRED/${label}`, -paid, 'Card bills')
      add(on, card, 'PAYMENT RECEIVED', paid, 'Card bills')
    }
  }
  const lately = addDays(now, -2)
  add(lately, bank, 'UPI/NEW STATIONERS/84412', -340, 'Other')
  saveRows(db, rows, null, 'Demo entries')
  db.prepare(`UPDATE transactions SET category_id = NULL WHERE description LIKE '%NEW STATIONERS%'`).run()

  const cardId = (name: string) => Number(db.prepare('SELECT id FROM accounts WHERE name = ?').get(name)!.id)
  const bill = db.prepare('INSERT INTO bills (account_id, statement_date, due_date, total, minimum, paid_on) VALUES (?, ?, ?, ?, ?, ?)')
  for (const b of billed) bill.run(cardId(b.card), b.statement, b.due, b.total, Math.round(b.total / 2000) * 100, null)
  const terms = db.prepare('INSERT INTO card_terms (account_id, fee, fee_on, waiver, back) VALUES (?, ?, ?, ?, ?)')
  const point = db.prepare('INSERT INTO card_points (account_id, side, text, per_year) VALUES (?, ?, ?, ?)')
  terms.run(cardId(gold), 99900, addMonthsToDate(now, -8), 20000000, 1.5)
  terms.run(cardId(fuel), 49900, addMonthsToDate(now, -10), 3000000, 4)
  const lounge = point.run(cardId(gold), 'good', 'Airport lounge visits', 8).lastInsertRowid
  point.run(cardId(gold), 'good', 'Movie ticket, buy one get one', 12)
  point.run(cardId(gold), 'bad', '3.5% extra on payments in other currencies', null)
  point.run(cardId(fuel), 'good', 'No fuel surcharge', null)
  point.run(cardId(fuel), 'bad', 'Points only on fuel and highways', null)
  for (const ago of [20, 75, 130]) db.prepare('INSERT INTO card_uses (point_id, date) VALUES (?, ?)').run(lounge, addDays(now, -ago))
  const policy = db.prepare(`INSERT INTO policies (kind, name, covers, insurer, number, helpline, note, cover, premium, every, due_on, ends_on, account_id, whose, nominee)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  policy.run('vehicle', 'Scooter policy', 'Blue scooter', 'Banyan General', 'SAMPLE-4417', '1800 000 0001', 'Own damage and third party. Does not cover the battery.', 7200000, 184000, 'year', addDays(now, 18), null, cardId(gold), 'mine', null)
  policy.run('health', 'Family health policy', 'Me and Ma', 'Peepal Health', 'SAMPLE-9023', '1800 000 0002', 'Room rent up to ₹5,000 a day. Knee surgery only after two years.', 100000000, 1465000, 'year', addMonthsToDate(now, 5), null, cardId(bank), 'both', null)
  policy.run('health', 'Top up for Ma', 'Ma', 'Peepal Health', 'SAMPLE-9088', '1800 000 0002', 'Starts paying once the family policy is used up.', 50000000, 620000, 'year', addMonthsToDate(now, 8), null, cardId(bank), 'family', null)
  policy.run('life', 'Term plan', 'Me', 'Banyan Life', 'SAMPLE-1180', null, 'Does not pay in the first year if the cause was hidden from the insurer.', 1000000000, 312000, 'quarter', addDays(now, 40), addMonthsToDate(now, 360), cardId(bank), 'mine', 'Ma')
  const plan = db.prepare("INSERT INTO planned (name, kind, amount, every, due_on, account_id) VALUES (?, 'sip', ?, 'month', ?, ?)")
  plan.run('Lotus Flexi Fund', 200000, addDays(now, 3), cardId(bank))
  plan.run('Peepal Gold Fund', 150000, addDays(now, 8), cardId(bank))
  db.prepare("INSERT INTO planned (name, kind, label, amount, every, due_on, account_id) VALUES ('Pocket money for Ma', 'bill', 'Family', 300000, 'month', ?, ?)").run(addDays(now, 6), cardId(bank))
  const loan = db.prepare('INSERT INTO loans (name, direction, principal, rate, emi, first_due, account_id, why, rate_type, close_fee, close_after, terms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
  const start = `${addMonths(now.slice(0, 7), -14)}-05`
  loan.run('Lotus personal loan', 'borrowed', 26500000, 11.9, emiFor(26500000, 11.9, 36), start, cardId(bank),
    'Moving house and new furniture', 'fixed', 4, 12, 'Part payments once a year, up to a quarter of what is left. ₹500 for an EMI that bounces.')
  loan.run('Laptop EMI', 'borrowed', 2399000, 0, 266600, `${addMonths(now.slice(0, 7), -3)}-12`, cardId(gold), 'Laptop for work', null, null, null, 'The shop pays the interest. Closing early does not bring any money back.')
  const friend = loan.run('Rohan', 'lent', 1500000, 0, null, addMonthsToDate(now, -4), null, 'Bike repair after the rains', null, null, null, 'Pays back when the next project is done.').lastInsertRowid
  db.prepare('INSERT INTO loan_payments (loan_id, date, amount) VALUES (?, ?, ?)').run(friend, addDays(now, -31), 500000)

  // The bank's name and the wordings are made up. The first mail is a payment that the demo's own entries already hold.
  const on = (ago: number) => addDays(now, -ago).split('-').reverse().join('-')
  const mails: [ago: number, from: string, subject: string, text: string][] = [
    [2, 'alerts@neem.example', 'Payment from your account', `Rs.340.00 has been debited from account 4821 to VPA paper@neem NEW STATIONERS on ${on(2)}.`],
    [1, 'alerts@neem.example', 'Payment from your account', `Rs.286.00 has been debited from account 4821 to VPA basket@neem FRESH BASKET on ${on(1)}.`],
    [1, 'cards@marigold.example', 'You used your card', `Rs 412.00 spent on your Marigold card ending 7702 at BIRYANI HOUSE on ${on(1)}.`],
    [1, 'cards@marigold.example', 'You used your card', `Rs 1,299.00 spent on your Marigold card ending 7702 at MYNTRA on ${on(1)}.`],
    [0, 'cards@marigold.example', 'You used your card', `Rs 60.00 spent on your Marigold card ending 7702 at CHAI POINT on ${on(0)}.`],
    [0, 'cards@marigold.example', 'Money back on your card', `A refund of Rs 799.00 from MYNTRA has been credited to your card ending 7702 on ${on(0)}.`],
    [0, 'alerts@peepal.example', 'You used your card', `Rs 150.00 spent on your Peepal card ending 5512 at CITY METRO on ${on(0)}.`],
    [3, 'billing@peepal.example', 'Your statement', `Statement for your card ending 5512.\n\nTotal amount due: Rs 2,480.00\n\nMinimum amount due: Rs 200.00\n\nPayment due date: ${on(-15)}`],
    [4, 'cards@highway.example', 'Your fuel card statement is ready', 'The statement for your card ending 3358 is attached. Open it with your password.'],
  ]
  takeMails(db, mails.map(([ago, from, subject, text], i) => ({ id: `demo:${i}`, from, subject, date: addDays(now, -ago), text })))
}

/** A year of an invented lunch box business, to show a second book. */
function fillShop(db: DatabaseSync) {
  const roll = dice(11)
  const between = (a: number, b: number) => Math.round(a + roll() * (b - a))
  const now = today()
  const rows: Parameters<typeof saveRows>[1] = []
  db.prepare('INSERT INTO accounts (name, kind, last4, opening_balance) VALUES (?, ?, ?, ?)').run('Neem Bank Current', 'bank', '6034', 3500000)
  const add = (date: string, description: string, rupees: number, category: string) => {
    if (date <= now) rows.push({ date, account: 'Neem Bank Current', description, amount: rupees * 100, category })
  }
  for (let back = 11; back >= 0; back--) {
    const m = addMonths(now.slice(0, 7), -back)
    const day = (d: number) => `${m}-${String(d).padStart(2, '0')}`
    for (const d of [7, 14, 21, 28]) {
      add(day(d), 'UPI/Lunch box orders', between(15500, 21500) + (11 - back) * 350, 'Sales')
      add(day(d - 2), 'UPI/Green Leaf Mart', -between(5200, 7400), 'Stock and materials')
      add(day(d - 1), 'UPI/Paper Box Supply', -between(600, 1100), 'Packaging')
    }
    add(day(1), 'UPI/Kitchen rent', -9000, 'Shop rent')
    add(day(5), 'UPI/Kitchen helper', -11000, 'Wages')
    add(day(10), 'UPI/City Power/Bill', -between(1400, 2300), 'Electricity')
    add(day(20), 'UPI/Scooter fuel', -between(1500, 2600), 'Delivery and travel')
  }
  saveRows(db, rows, null, 'Demo entries')
}

/** Puts the demo's two books on an empty shelf. */
export function fillDemoShelf(shelf: Shelf): Shelf {
  fillDemo(shelf.get(shelf.create('Home', 'personal', DESIGNS[0].look).id)!.db)
  fillShop(shelf.get(shelf.create('Lunch box business', 'business', DESIGNS.find((d) => d.name === 'Office ledger')!.look).id)!.db)
  return shelf
}
