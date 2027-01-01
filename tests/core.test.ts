import assert from 'node:assert/strict'
import { test } from 'node:test'
import { guessCategory } from '../shared/icons.ts'
import { cardYear } from '../shared/cards.ts'
import { addMonthsToDate, isDate } from '../shared/dates.ts'
import { closeEarly, emiFor, leftOn, loanStatus, payExtra, schedule } from '../shared/loan.ts'
import { iconFor } from '../shared/icons.ts'
import { premiumsAhead } from '../shared/policies.ts'
import { merchantOf } from '../shared/merchant.ts'
import { findPattern } from '../shared/recurring.ts'
import { guessKind, readStatement } from '../server/importer.ts'
import { readAmount, readDate } from '../shared/read.ts'

test('month ends stay inside the month', () => {
  assert.equal(addMonthsToDate('2026-01-31', 1), '2026-02-28')
  assert.equal(isDate('2026-02-30'), false)
})

test('EMI matches the standard bank formula', () => {
  // 1,00,000 at 12% for 12 months is the textbook 8,884.88.
  assert.equal(emiFor(10000000, 12, 12), 888488)
  assert.equal(emiFor(1200000, 0, 12), 100000)
})

test('a loan clears exactly and its parts add up', () => {
  const loan = { principal: 10000000, rate: 12, emi: 888488, firstDue: '2026-01-05' }
  const rows = schedule(loan)
  assert.equal(rows.at(-1)!.balance, 0)
  assert.equal(rows.reduce((s, r) => s + r.paid - r.interest, 0), loan.principal)
  const s = loanStatus(loan, [], '2026-06-05')
  assert.equal(s.instalmentsPaid, 6)
  assert.equal(s.outstanding + s.paidPrincipal, loan.principal)
  assert.equal(s.next!.date, '2026-07-05')
})

test('a rounded EMI never adds a month for a few leftover paise', () => {
  for (const [principal, rate, months] of [[26500000, 11.9, 36], [5000000, 10.5, 60], [2399000, 14, 9], [400000000, 8.6, 240]] as const) {
    const rows = schedule({ principal, rate, emi: emiFor(principal, rate, months), firstDue: '2026-01-05' })
    assert.equal(rows.length, months)
    assert.equal(rows.at(-1)!.balance, 0)
  }
})

test('an EMI below the interest is reported, not looped', () => {
  const s = loanStatus({ principal: 10000000, rate: 24, emi: 100000, firstDue: '2026-01-05' }, [], '2026-06-05')
  assert.equal(s.neverEnds, true)
})

test('what is left on any date matches the status worked out for that date', () => {
  const loan = { principal: 50000000, rate: 9.5, emi: 1050000, firstDue: '2025-01-31' }
  const extras = [{ date: '2025-06-10', amount: 2000000 }, { date: '2026-02-28', amount: 500000 }]
  const rows = schedule(loan, extras)
  for (const on of ['2024-12-31', '2025-01-31', '2025-06-10', '2025-06-30', '2026-03-01', '2027-08-15', '2040-01-01'])
    assert.equal(leftOn(loan, extras, rows, on), loanStatus(loan, extras.filter((e) => e.date <= on), on).outstanding, on)
})

test('paying extra saves months and interest', () => {
  const r = payExtra({ principal: 26500000, rate: 11.9, emi: emiFor(26500000, 11.9, 36), firstDue: '2026-01-05' }, [], '2026-06-01', 200000)
  assert.ok(r.monthsSaved > 0 && r.interestSaved > 0)
})

test('repeating charges need a steady gap and a steady price', () => {
  const monthly = ['2026-08-04', '2026-09-04', '2026-10-04', '2026-11-04'].map((date) => ({ date, amount: 49900 }))
  assert.equal(findPattern(monthly, '2026-11-20')!.next, '2026-12-04')
  assert.equal(findPattern([...monthly, { date: '2026-12-04', amount: 64900 }], '2026-12-05')!.change, 15000)
  assert.equal(findPattern(monthly, '2027-03-01')!.active, false)
  assert.equal(findPattern(['2026-08-04', '2026-08-09', '2026-10-01'].map((date) => ({ date, amount: 100 })), '2026-10-02'), null)
  assert.equal(findPattern(monthly.map((c, i) => ({ ...c, amount: 1000 * (i * i + 1) })), '2026-11-20'), null)
})

test('bank dates and amounts', () => {
  assert.equal(readDate('05/12/2026'), '2026-12-05')
  assert.equal(readDate('5-Dec-26'), '2026-12-05')
  assert.equal(readDate('05 Dec 2026 10:22'), '2026-12-05')
  assert.equal(readDate('31/02/2026'), null)
  assert.equal(readAmount('1,23,456.78'), 12345678)
  assert.equal(readAmount('₹ 500.00 Dr'), -50000)
  assert.equal(readAmount('(20)'), -2000)
  assert.equal(readAmount('Closing'), null)
})

test('names come out of bank narrations', () => {
  assert.equal(merchantOf('PCD/0000/NETFLIX/1111222233334444/10:00'), 'Netflix')
  assert.equal(merchantOf('UPI/SHARMA KIRANA/100000000001/UPI'), 'Sharma Kirana')
  assert.equal(merchantOf('UPI/Axis/100000000002/payment on CRED'), 'CRED')
})

test('statement with heading lines, debit and credit columns', () => {
  const p = readStatement(['Account statement,,,', 'Name,Someone,,', 'Txn Date,Narration,Withdrawal Amt,Deposit Amt',
    '01/12/2026,"UPI/SHOP, ONE",250.00,', '02/12/2026,Salary,,"90,000.00"', ',Closing balance,,'].join('\n'))
  assert.deepEqual(p.rows.map((r) => r.amount), [-25000, 9000000])
  assert.equal(p.rows[0].description, 'UPI/SHOP, ONE')
  assert.deepEqual(p.skipped, [{ line: 6, why: 'no date' }])
})

test('a category from another tool counts the way its name says', () => {
  for (const [name, kind] of [['Loans and salary advance', 'loan'], ['Salary', 'income'], ['Credit card payment', 'moved'], ['Home loan EMI', 'loan'], ['Mutual funds', 'invest'], ['Bought on EMI', 'moved'], ['EMI purchases', 'moved'], ['Gifts', 'spend']]) assert.equal(guessKind(name), kind, name)
})

test('a card year runs from fee to fee', () => {
  assert.deepEqual(cardYear('2024-03-10', '2026-03-09'), { from: '2025-03-10', to: '2026-03-09' })
  assert.deepEqual(cardYear('2024-03-10', '2026-03-10'), { from: '2026-03-10', to: '2027-03-09' })
  assert.deepEqual(cardYear('2027-01-15', '2026-12-30'), { from: '2026-01-15', to: '2027-01-14' })
  assert.deepEqual(cardYear('2024-02-29', '2026-02-28'), { from: '2026-02-28', to: '2027-02-27' })
  assert.deepEqual(cardYear(null, '2026-12-30'), { from: '2026-01-01', to: '2026-12-31' })
})

test('an entry gets a picture from who was paid, then its category, then how it counts', () => {
  assert.equal(iconFor('Netflix', { name: 'Subscriptions', kind: 'spend' }, -100), 'film')
  assert.equal(iconFor('Sharma Kirana', null, -100), 'basket')
  assert.equal(iconFor('Corner Place', { name: 'Eating out', kind: 'spend' }, -100), 'plate')
  assert.equal(iconFor('Netflix', { name: 'Fun', kind: 'spend', icon: 'gift' }, -100), 'gift', 'the one a person chose wins')
  assert.equal(iconFor('Corner Place', { name: 'Rent', kind: 'spend' }, -100), 'home')
  assert.equal(iconFor('Someone', null, 100), 'coins')
  assert.equal(iconFor('Someone', null, -100), 'rupee')
  // Short words inside longer ones do not count.
  assert.equal(iconFor('Current Traders', null, -100), 'rupee')
  assert.equal(iconFor('Steamed Catering', null, -100), 'rupee')
})

test('closing a loan early adds the days of interest and the charge, and waits when it must', () => {
  const loan = { principal: 12000000, rate: 12, emi: emiFor(12000000, 12, 12), firstDue: '2026-01-05', closeFee: 2, closeAfter: null as number | null }
  const rows = schedule(loan), c = closeEarly(loan, [], '2026-06-15')!
  assert.equal(c.left, leftOn(loan, [], rows, '2026-06-15'))
  assert.equal(c.interest, Math.round((c.left * 12 * 10) / 36500), 'ten days since the EMI on the 5th')
  assert.equal(c.fee, Math.round(c.left * 0.02))
  assert.equal(c.total, c.left + c.interest + c.fee)
  assert.equal(c.saves, rows.filter((r) => r.date > '2026-06-15').reduce((s, r) => s + r.interest, 0) - c.interest - c.fee)
  assert.ok(closeEarly({ ...loan, closeFee: 50 }, [], '2026-06-15')!.saves < 0)
  assert.deepEqual((({ on, wait, interest }) => [on, wait, interest])(closeEarly({ ...loan, closeAfter: 9 }, [], '2026-06-15')!), ['2026-09-05', true, 0])
  assert.equal(closeEarly({ ...loan, closeAfter: 12 }, [], '2026-06-15'), null)
  assert.equal(closeEarly(loan, [], '2027-06-15'), null, 'already over')
})

test('premiums ahead fall in their months, stop when the cover ends, and a late one counts now', () => {
  const p = (premium: number, every: 'month' | 'quarter' | 'year' | 'once', dueOn: string | null, endsOn: string | null = null) => ({ premium, every, dueOn, endsOn })
  const totals = (...ps: ReturnType<typeof p>[]) => premiumsAhead(ps, '2026-11-15').map((m) => m.total)
  assert.deepEqual(totals(p(5, 'quarter', '2026-12-31')), [0, 5, 0, 0, 5, 0, 0, 5, 0, 0, 5, 0])
  assert.deepEqual(totals(p(7, 'year', '2026-10-01')), [7, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 7])
  assert.deepEqual(totals(p(3, 'month', '2026-11-20', '2027-01-25')), [3, 3, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0])
  assert.deepEqual(totals(p(9, 'once', '2027-02-01'), p(1, 'year', null)), [0, 0, 0, 9, 0, 0, 0, 0, 0, 0, 0, 0])
})

test('a shop that was never sorted gets a likely category, only from the ones in the book', () => {
  assert.equal(guessCategory('Chai Point', ['Groceries', 'Eating out']), 'Eating out')
  assert.equal(guessCategory('City Metro', ['Travel']), 'Travel')
  assert.equal(guessCategory('Chai Point', ['Groceries']), null)
  assert.equal(guessCategory('Ramesh K', ['Eating out']), null)
})
