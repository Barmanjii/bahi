import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { MonthView } from '../shared/types.ts'
import { addDays, addMonthsToDate, today } from '../shared/dates.ts'
import { buildApp } from '../server/app.ts'
import { openLedger } from '../server/db.ts'
import { fillDemo } from '../server/demo.ts'

/** A fresh ledger in memory with a small client around it. */
function fresh() {
  const db = openLedger(':memory:')
  const app = buildApp(db, false)
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const r = await app.request(`http://localhost${path}`, { method, headers: { host: 'localhost:4321', 'content-type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined })
    return { status: r.status, json: await r.json() as any }
  }
  return { db, call }
}

const CSV = `Date,Account,Description,Amount,Category
2026-11-01,Home Bank,Salary,90000,Salary
2026-11-02,Home Bank,Rent,-20000,Rent
2026-11-03,Home Bank,Flatmate share of rent,8000,Rent
2026-11-04,Home Bank,Tea,-20,Eating out
2026-11-04,Home Bank,Tea,-20,Eating out
2026-11-05,Home Bank,Card payment,-5000,Card bills
2026-11-06,Home Bank,Loan money,50000,Loan repayments
2026-11-07,Home Bank,Loan EMI,-3000,Loan repayments`

const alert = (rupees: string, shop: string, on: string, last4 = '4821') => ({ text: `Rs ${rupees} spent on your card ending ${last4} at ${shop} on ${on}. Thank you.` })

test('a payment from a mail waits in the inbox, is added once, and is not doubled by the statement', async () => {
  const { call } = fresh()
  await call('POST', '/api/accounts', { name: 'Neem card', kind: 'card', last4: '4821' })
  const now = today(), dmy = now.split('-').reverse().join('-')
  assert.deepEqual((await call('POST', '/api/inbox', alert('250.00', 'DOSA CORNER', dmy))).json, { found: 1 })
  assert.equal((await call('POST', '/api/inbox', alert('250.00', 'DOSA CORNER', dmy))).status, 400)
  assert.equal((await call('GET', '/api/setup')).json.waiting, 1)
  const [item] = (await call('GET', '/api/inbox')).json
  assert.deepEqual([item.who, item.amount, item.have], ['Dosa Corner', -25000, null])
  assert.deepEqual((await call('POST', '/api/inbox/add', { items: [{ id: item.id }] })).json, { added: 1 })
  assert.deepEqual((await call('POST', '/api/inbox/add', { items: [{ id: item.id }] })).json, { added: 0 })

  // The statement dates it two days later. It has a second, equal payment that no mail told about.
  const csv = `Date,Account,Description,Amount\n${addDays(now, 2)},Neem card,POS DOSA CORNER 991,-250\n${addDays(now, 2)},Neem card,POS DOSA CORNER 991,-250`
  assert.deepEqual((await call('POST', '/api/import', { text: csv })).json, { added: 1, already: 1, skipped: 0 })
  assert.deepEqual((await call('POST', '/api/import', { text: csv })).json, { added: 0, already: 2, skipped: 0 })
  assert.equal((await call('GET', '/api/transactions')).json.count, 2)
})

test('a mail about a payment that a statement brought first is marked, and can still be added', async () => {
  const { call } = fresh()
  await call('POST', '/api/accounts', { name: 'Neem card', kind: 'card', last4: '4821' })
  const now = today(), dmy = now.split('-').reverse().join('-')
  await call('POST', '/api/import', { text: `Date,Account,Description,Amount\n${now},Neem card,DOSA CORNER,-250` })
  await call('POST', '/api/inbox', alert('250.00', 'DOSA CORNER', dmy))
  await call('POST', '/api/inbox', { text: `${alert('250.00', 'DOSA CORNER', dmy).text} Bye.` })
  // One entry can only answer for one mail.
  const items = (await call('GET', '/api/inbox')).json
  assert.deepEqual(items.map((i: any) => i.have === null).sort(), [false, true])
  const same = items.find((i: any) => i.have !== null)
  assert.deepEqual((await call('POST', '/api/inbox/add', { items: [{ id: same.id, again: true }] })).json, { added: 1 })
  assert.equal((await call('GET', '/api/transactions')).json.count, 2)
})

test('digits that are not known yet can be tied to an account, now and for later mails', async () => {
  const { call } = fresh()
  await call('POST', '/api/accounts', { name: 'Neem Bank', kind: 'bank', last4: '1190' })
  const id = (await call('GET', '/api/setup')).json.accounts[0].id, dmy = today().split('-').reverse().join('-')
  await call('POST', '/api/inbox', alert('90', 'CITY METRO', dmy, '5512'))
  assert.equal((await call('GET', '/api/inbox')).json[0].accountId, null)
  assert.equal((await call('POST', '/api/inbox/account', { last4: '55', accountId: id })).status, 400)
  await call('POST', '/api/inbox/account', { last4: '5512', accountId: id })
  await call('POST', '/api/inbox', alert('91', 'CITY METRO', dmy, '5512'))
  const items = (await call('GET', '/api/inbox')).json
  assert.deepEqual(items.map((i: any) => i.accountId), [id, id])
  await call('POST', '/api/inbox/skip', { ids: [items[0].id] })
  assert.equal((await call('GET', '/api/inbox')).json.length, 1)
  await call('POST', '/api/inbox/back', { ids: [items[0].id] })
  assert.deepEqual((await call('GET', '/api/inbox')).json.map((i: any) => i.id), items.map((i: any) => i.id))
  await call('POST', '/api/inbox/skip', { ids: [items[0].id] })
  assert.equal((await call('GET', '/api/setup')).json.accounts[0].last4, '1190')
})

test('a mail that was cleared can come back, and its entry stays in the book once', async () => {
  const { call } = fresh(), dmy = today().split('-').reverse().join('-')
  await call('POST', '/api/accounts', { name: 'Neem Bank', kind: 'bank', last4: '5512' })
  await call('POST', '/api/inbox', alert('92', 'CITY METRO', dmy, '5512'))
  const [first] = (await call('GET', '/api/inbox')).json
  await call('POST', '/api/inbox/add', { items: [{ id: first.id }] })
  assert.equal((await call('GET', '/api/inbox')).json.length, 0)
  await call('POST', '/api/inbox/back', { ids: [first.id] })
  const [again] = (await call('GET', '/api/inbox')).json
  assert.equal(again.id, first.id)
  assert.notEqual(again.have, null)
  await call('POST', '/api/inbox/add', { items: [{ id: first.id }] })
  assert.equal((await call('GET', '/api/transactions')).json.count, 1)
  assert.equal((await call('POST', '/api/inbox/back', { ids: 'all' })).status, 400)
})

test('a bill from a mail joins the card, and the same bill is not added twice', async () => {
  const { call } = fresh()
  await call('POST', '/api/accounts', { name: 'Neem card', kind: 'card', last4: '4821' })
  const due = addDays(today(), 15), text = `Statement for card ending 4821.\n\nTotal amount due: Rs 2,480.00\n\nPayment due date: ${due.split('-').reverse().join('/')}`
  await call('POST', '/api/inbox', { text })
  const [bill] = (await call('GET', '/api/inbox')).json
  assert.deepEqual((await call('POST', '/api/inbox/add', { items: [{ id: bill.id }, { id: bill.id }] })).json, { added: 1 })
  assert.deepEqual((await call('GET', '/api/setup')).json.bills.map((b: any) => [b.total, b.dueDate]), [[248000, due]])
  await call('POST', '/api/inbox', { text: `Reminder. ${text}` })
  assert.notEqual((await call('GET', '/api/inbox')).json[0].have, null)
})

test('a payment of exactly a card bill closes that bill, from pasted messages and from a statement', async () => {
  const { call } = fresh()
  for (const a of [{ name: 'Neem Bank', kind: 'bank', last4: '4821' }, { name: 'Neem card', kind: 'card', last4: '1190' }, { name: 'Palm card', kind: 'card', last4: '7702' }]) await call('POST', '/api/accounts', a)
  const accounts = (await call('GET', '/api/setup')).json.accounts, id = (name: string) => accounts.find((a: any) => a.name === name).id
  const now = today(), dmy = now.split('-').reverse().join('-')
  for (const [card, total] of [['Neem card', 123400], ['Palm card', 55500]] as const) await call('POST', '/api/bills', { accountId: id(card), statementDate: addDays(now, -10), dueDate: addDays(now, 5), total })
  const sms = (amount: string, who: string) => `Neem Bank Savings Account XX821 is debited for Rs ${amount} on ${dmy} at 10:11:12 for payment to ${who} from UPI App. UPI Ref. No.: 612345678901.`
  assert.deepEqual((await call('POST', '/api/inbox', { text: `${sms('1,234.00', 'Neem Cards')}\n\n${sms('75.00', 'Chai Point')}` })).json, { found: 2 })
  const items = (await call('GET', '/api/inbox')).json, bill = items.find((i: any) => i.amount === -123400), tea = items.find((i: any) => i.amount === -7500)
  assert.deepEqual([bill.accountId, bill.pays.card, tea.pays], [id('Neem Bank'), 'Neem card', null])
  await call('POST', '/api/inbox/add', { items: items.map((i: any) => ({ id: i.id, categoryId: i.categoryId })) })
  const paid = async () => Object.fromEntries((await call('GET', '/api/setup')).json.bills.map((b: any) => [b.accountId, b.paidOn]))
  assert.deepEqual(await paid(), { [id('Neem card')]: now, [id('Palm card')]: null })
  await call('POST', '/api/import', { text: `Date,Account,Description,Amount\n${now},Neem Bank,UPI PALM CARDS,-555\n${now},Neem Bank,UPI SHOP,-556` })
  assert.deepEqual(await paid(), { [id('Neem card')]: now, [id('Palm card')]: now })
  // A shop that is sorted already is not paying a bill, even when the amount happens to be the same.
  await call('POST', '/api/bills', { accountId: id('Palm card'), statementDate: now, dueDate: addDays(now, 20), total: 50000 })
  const shopping = (await call('GET', '/api/setup')).json.categories.find((c: any) => c.name === 'Shopping').id, shop = (await call('GET', '/api/transactions')).json.rows.find((t: any) => t.amount === -55600)
  await call('PATCH', `/api/transactions/${shop.id}`, { categoryId: shopping, everywhere: true })
  await call('POST', '/api/import', { text: `Date,Account,Description,Amount\n${now},Neem Bank,UPI SHOP,-500` })
  assert.equal((await call('GET', '/api/setup')).json.bills.find((b: any) => b.total === 50000).paidOn, null)
  const entries = (await call('GET', '/api/transactions')).json, moved = (await call('GET', '/api/setup')).json.categories.find((c: any) => c.name === 'Card bills').id
  assert.deepEqual(entries.rows.filter((t: any) => t.categoryId === moved).map((t: any) => t.amount).sort(), [-123400, -55500])
})

test('patterns show what went up, what is bought often and what subscriptions cost, and remember a pick', async () => {
  const { call } = fresh()
  assert.deepEqual((await call('GET', '/api/patterns')).json, { months: [], cuts: [], trends: [], week: [0, 0, 0, 0, 0, 0, 0], places: [] })
  const now = today().slice(0, 7), rows = ['Date,Account,Description,Amount,Category']
  for (let back = 6; back >= 0; back--) {
    const m = addMonthsToDate(`${now}-01`, -back).slice(0, 7)
    rows.push(`${m}-01,Home Bank,Salary,90000,Salary`, `${m}-02,Home Bank,Rent,-20000,Rent`, `${m}-03,Home Bank,NETFLIX,${back > 2 ? -500 : -600},Subscriptions`)
    rows.push(`${m}-05,Home Bank,Fuel,${back > 3 ? -1000 : -2000},Fuel and travel`)
    for (let d = 10; d < 18; d++) rows.push(`${m}-${d},Home Bank,Snack corner,-100,Eating out`)
    // A trip taken once is not a habit.
    if (back === 1) rows.push(`${m}-20,Home Bank,Hotel,-30000,Shopping`)
  }
  await call('POST', '/api/import', { text: rows.join('\n') })
  const seen = (await call('GET', '/api/patterns')).json
  assert.equal(seen.months.length, 6)
  assert.deepEqual(seen.cuts.map((c: any) => [c.kind, c.name, c.saves]), [['rise', 'Fuel and travel', 1200000], ['subscription', 'Netflix', 720000], ['often', 'Eating out', 520000]])
  assert.deepEqual([seen.places[0].merchant, seen.places[0].total], ['Hotel', 3000000])
  await call('POST', '/api/patterns/pick', { key: seen.cuts[2].key, picked: true })
  assert.deepEqual((await call('GET', '/api/patterns')).json.cuts.map((c: any) => c.picked), [false, false, true])
})

test('loading a file twice adds nothing, and equal charges on one day both stay', async () => {
  const { call } = fresh()
  assert.deepEqual((await call('POST', '/api/import', { text: CSV })).json, { added: 8, already: 0, skipped: 0 })
  assert.deepEqual((await call('POST', '/api/import', { text: CSV })).json, { added: 0, already: 8, skipped: 0 })
})

test('a file of card entries goes to the right cards, by name or last four digits', async () => {
  const { call } = fresh()
  await call('POST', '/api/accounts', { name: 'Neem Gold', kind: 'card', last4: '4821' })
  await call('POST', '/api/accounts', { name: 'Neem Savings', kind: 'bank', last4: '7702' })
  const text = 'Date,Card,Description,Amount,Category\n2026-11-01,neem gold,Tea,-20,Eating out\n2026-11-02,Neem XX4821,Shoes,-900,Footwear\n2026-11-03,Platinum 7702,Books,-300,\n2026-11-04,neem gold,Thanks,5000,Credit card payment'
  const seen = (await call('POST', '/api/import/preview', { text })).json
  assert.deepEqual(seen.accounts, [{ name: 'neem gold', is: 'Neem Gold', kind: 'card' }, { name: 'Neem XX4821', is: 'Neem Gold', kind: 'card' }, { name: 'Platinum 7702', is: null, kind: 'card' }])
  assert.deepEqual(seen.newCategories, [{ name: 'Footwear', kind: 'spend' }, { name: 'Credit card payment', kind: 'moved' }])
  assert.equal((await call('POST', '/api/import', { text })).json.added, 4)
  assert.equal((await call('POST', '/api/import', { text })).json.added, 0)
  const { accounts } = (await call('GET', '/api/setup')).json
  assert.deepEqual(accounts.map((a: any) => [a.name, a.kind, a.last4, a.count]).sort(), [['Neem Gold', 'card', '4821', 3], ['Neem Savings', 'bank', '7702', 0], ['Platinum 7702', 'card', '7702', 1]])
})

test('loans load from a file once, and a line that cannot be used says why', async () => {
  const { call } = fresh()
  await call('POST', '/api/accounts', { name: 'Neem Gold', kind: 'card', last4: '4821' })
  const text = 'Name,Principal,Rate,EMI,Months,First EMI,Account,Why\nScooter loan,"80,000",10.5%,,24,05/02/2026,Other Bank,Scooter\nPhone,30000,0,5000,6,2026-10-12,Card 4821,\nBroken,50000,12,,,2026-10-12,,\nNo date,50000,0,,,,,'
  const seen = (await call('POST', '/api/import/loans', { text })).json
  assert.deepEqual(seen.map((l: any) => [l.name, l.principal, l.emi, l.firstDue, l.paidFrom]), [['Scooter loan', 8000000, 371008, '2026-02-05', null], ['Phone', 3000000, 500000, '2026-10-12', 'Neem Gold'], ['Broken', null, null, null, null], ['No date', null, null, null, null]])
  assert.match(seen[2].problem, /EMI or the number of months/)
  assert.equal((await call('GET', '/api/setup')).json.loans.length, 0, 'looking does not save')
  await call('POST', '/api/import/loans', { text, save: true })
  assert.deepEqual((await call('POST', '/api/import/loans', { text, save: true })).json.map((l: any) => l.have), [true, true, false, false])
  assert.deepEqual((await call('GET', '/api/setup')).json.loans.map((l: any) => [l.name, l.rate, l.accountId, l.why]), [['Scooter loan', 10.5, null, 'Scooter'], ['Phone', 0, 1, null]])
  assert.equal((await call('POST', '/api/import/loans', { text: 'Date,Description,Amount\n2026-12-01,Tea,-20' })).status, 400)
})

test('a salary paid in the last week can count in the next month', async () => {
  const { call } = fresh()
  await call('POST', '/api/import', { text: 'Date,Account,Description,Amount,Category\n2026-01-24,Bank,Early pay,100,Salary\n2026-01-25,Bank,Pay,1000,Salary\n2026-01-31,Bank,Tea,-20,Eating out\n2026-02-28,Bank,Pay,2000,Salary\n2025-12-31,Bank,Pay,4000,Salary' })
  const income = async (m: string) => (await call('GET', `/api/month/${m}`)).json.totals.in / 100
  assert.deepEqual([await income('2026-01'), await income('2026-02'), await income('2026-03')], [1100, 2000, 0])
  const salary = (await call('GET', '/api/setup')).json.categories.find((c: any) => c.name === 'Salary')
  assert.equal((await call('PUT', `/api/categories/${salary.id}`, { ...salary, early: true })).status, 200)
  assert.deepEqual([await income('2026-01'), await income('2026-02'), await income('2026-03')], [4100, 1000, 2000])
  assert.equal((await call('GET', '/api/month/2026-01')).json.totals.spend, 2000)
  assert.deepEqual((await call('GET', '/api/year/2026')).json.months.slice(0, 3).map((m: any) => m.in / 100), [4100, 1000, 2000])
  assert.equal((await call('GET', `/api/transactions?month=2026-02&category=${salary.id}`)).json.in, 100000)
})

test('a purchase on EMI counts through its instalments only', async () => {
  const { call } = fresh()
  await call('POST', '/api/accounts', { name: 'Gold card', kind: 'card' })
  await call('POST', '/api/bills', { accountId: 1, statementDate: '2026-10-10', dueDate: '2026-10-28', total: 100000 })
  await call('POST', '/api/import', { text: 'Date,Card,Description,Amount,Category\n2026-10-12,Gold card,Phone,-30000,Bought on EMI\n2026-10-13,Gold card,Turned into EMI,30000,Bought on EMI\n2026-11-05,Gold card,Phone 1 of 6,-5000,Loan repayments' })
  const [oct, nov] = [(await call('GET', '/api/month/2026-10')).json, (await call('GET', '/api/month/2026-11')).json]
  assert.deepEqual([oct.totals.spend, oct.totals.loan, nov.totals.spend, nov.totals.loan], [0, 0, 0, 500000])
  assert.equal((await call('GET', '/api/setup')).json.bills[0].paid, 0, 'the credit is not a payment of the bill')
})

test('a card bill lists what was bought between it and the bill before it', async () => {
  const { call } = fresh()
  await call('POST', '/api/accounts', { name: 'Test Card', kind: 'card' })
  const { categories } = (await call('GET', '/api/setup')).json
  const id = (name: string) => categories.find((c: any) => c.name === name).id
  for (const [date, amount, category] of [['2026-10-05', -100, null], ['2026-10-10', -5000, null], ['2026-10-11', -30000, 'Shopping'], ['2026-10-20', 40000, 'Card bills'], ['2026-11-10', 10000, 'Shopping'], ['2026-11-11', -700, null]] as const) {
    await call('POST', '/api/transactions', { accountId: 1, date, amount, description: 'Shop', categoryId: category && id(category) })
  }
  const billed = async (bill?: number) => (await call('GET', `/api/accounts/1/billed${bill ? `?bill=${bill}` : ''}`)).json
  assert.equal(await billed(), null, 'no bill, so no dates to go by')
  for (const statementDate of ['2026-10-10', '2026-11-10', null]) await call('POST', '/api/bills', { accountId: 1, statementDate, dueDate: '2026-12-01', total: 20000 })
  assert.deepEqual([(await billed(1)).total, (await billed(1)).from], [5100, '2026-09-11'])
  const second = await billed(2)
  assert.deepEqual([second.from, second.to, second.total, second.rows.length], ['2026-10-11', '2026-11-10', 20000, 2], 'the payment is not a purchase, and the refund is taken off')
  assert.deepEqual(second.categories, [{ name: 'Shopping', total: 20000 }])
  assert.equal((await billed()).total, 700)
  assert.equal(await billed(3), null)
})

test('card bills and borrowed money do not count as spending or income', async () => {
  const { call } = fresh()
  await call('POST', '/api/import', { text: CSV })
  const m: MonthView = (await call('GET', '/api/month/2026-11')).json
  assert.equal(m.totals.in, 9000000)
  assert.equal(m.totals.spend, 1204000)
  assert.equal(m.totals.loan, 300000)
  assert.equal(m.totals.left, 9000000 - 1204000 - 300000)
  assert.equal(m.hiddenCardSpend, 500000)
  assert.deepEqual(m.moved.find((x) => x.name === 'Borrowed'), { name: 'Borrowed', in: 5000000, out: 0 })
})

test('a balance stays blank until an opening balance is given', async () => {
  const { call } = fresh()
  await call('POST', '/api/accounts', { name: 'Home Bank', kind: 'bank' })
  assert.equal((await call('GET', '/api/setup')).json.accounts[0].balance, null)
  await call('PUT', '/api/accounts/1', { name: 'Home Bank', kind: 'bank', openingBalance: 100 })
  assert.equal((await call('GET', '/api/setup')).json.accounts[0].balance, 100)
})

test('sorting one payment can sort the rest, and new imports follow', async () => {
  const { call } = fresh()
  await call('POST', '/api/import', { text: CSV })
  const setup = (await call('GET', '/api/setup')).json
  const shopping = setup.categories.find((c: any) => c.name === 'Shopping').id
  const tea = (await call('GET', '/api/transactions?q=tea')).json.rows[0]
  assert.equal((await call('PATCH', `/api/transactions/${tea.id}`, { categoryId: shopping })).json.others, 1)
  await call('PATCH', `/api/transactions/${tea.id}`, { categoryId: shopping, everywhere: true })
  await call('POST', '/api/import', { text: 'Date,Description,Amount\n2026-12-01,Tea,-20', accountId: 1 })
  assert.ok((await call('GET', '/api/transactions?q=tea')).json.rows.every((t: any) => t.categoryId === shopping))
})

test('other sites and other hosts are refused', async () => {
  const { call } = fresh()
  assert.equal((await call('GET', '/api/setup', undefined, { host: 'evil.example' })).status, 403)
  assert.equal((await call('GET', '/api/setup', undefined, { origin: 'https://evil.example' })).status, 403)
  assert.equal((await call('POST', '/api/delete_everything', { confirm: 'delete' }, { 'content-type': 'text/plain' })).status, 415)
})

test('a full card number is refused', async () => {
  const { call } = fresh()
  assert.equal((await call('POST', '/api/accounts', { name: 'Card', kind: 'card', last4: '4111111111111111' })).status, 400)
})

test('export holds everything and delete removes it', async () => {
  const { call } = fresh()
  await call('POST', '/api/import', { text: CSV })
  assert.equal((await call('GET', '/api/export')).json.transactions.length, 8)
  await call('POST', '/api/delete_everything', { confirm: 'delete' })
  assert.equal((await call('GET', '/api/export')).json.transactions.length, 0)
})

test('card payments settle a bill in parts, and a later bill is untouched', async () => {
  const { call } = fresh()
  await call('POST', '/api/accounts', { name: 'Card', kind: 'card' })
  for (const [statementDate, dueDate] of [['2026-10-10', '2026-10-30'], ['2026-11-10', '2026-11-30']]) await call('POST', '/api/bills', { accountId: 1, statementDate, dueDate, total: 100000 })
  const pay = async (date: string, amount: number) => {
    const { categories } = (await call('GET', '/api/setup')).json
    await call('POST', '/api/transactions', { accountId: 1, date, amount, description: 'Payment received', categoryId: categories.find((c: any) => c.name === 'Card bills').id })
    return (await call('GET', '/api/setup')).json.bills.map((b: any) => [b.statementDate, b.paid, b.paidOn])
  }
  assert.deepEqual(await pay('2026-10-20', 40000), [['2026-11-10', 0, null], ['2026-10-10', 40000, null]])
  assert.deepEqual(await pay('2026-10-28', 70000), [['2026-11-10', 0, null], ['2026-10-10', 100000, '2026-10-28']])
})

test('a card EMI is marked as part of the card bill', async () => {
  const { call } = fresh()
  await call('POST', '/api/accounts', { name: 'Card', kind: 'card' })
  await call('POST', '/api/loans', { name: 'Phone', direction: 'borrowed', principal: 1200000, months: 12, firstDue: today(), accountId: 1 })
  const { dues } = (await call('GET', '/api/setup')).json
  assert.deepEqual(dues.map((d: any) => [d.name, d.amount, d.group, d.onCard]), [['Phone', 100000, 'loan', true]])
})

test('a loan can be corrected, and nonsense interest is refused', async () => {
  const { call } = fresh()
  const loan = { name: 'Bank', direction: 'borrowed', principal: 1200000, months: 12, firstDue: '2026-01-05' }
  await call('POST', '/api/loans', loan)
  await call('PUT', '/api/loans/1', { ...loan, name: 'Other bank', emi: 200000 })
  assert.deepEqual((({ name, emi }) => [name, emi])((await call('GET', '/api/setup')).json.loans[0]), ['Other bank', 200000])
  assert.equal((await call('POST', '/api/loans', { ...loan, rate: 'lots' })).status, 400)
  await call('PUT', '/api/loans/1', { ...loan, why: 'New roof', rateType: 'floating', closeFee: '0', closeAfter: 6, terms: 'Part payments are free.' })
  assert.deepEqual((({ why, rateType, closeFee, closeAfter, terms }) => [why, rateType, closeFee, closeAfter, terms])((await call('GET', '/api/setup')).json.loans[0]), ['New roof', 'floating', 0, 6, 'Part payments are free.'])
  assert.equal((await call('PUT', '/api/loans/1', { ...loan, closeFee: '200' })).status, 400)
})

test('a statement can be taken out again', async () => {
  const { call } = fresh()
  await call('POST', '/api/import', { text: CSV, file: 'november.csv' })
  await call('POST', '/api/import', { text: CSV, file: 'again.csv' })
  const { imports } = (await call('GET', '/api/setup')).json
  assert.deepEqual(imports.map((i: any) => [i.name, i.count]), [['november.csv', 8]])
  await call('DELETE', `/api/imports/${imports[0].id}`)
  assert.equal((await call('GET', '/api/transactions')).json.count, 0)
})

test('only entries typed by hand can have their amount changed', async () => {
  const { call } = fresh()
  await call('POST', '/api/import', { text: CSV })
  const entry = { accountId: 1, date: '2026-11-09', amount: -500, description: 'Coffee' }
  assert.equal((await call('PATCH', '/api/transactions/1', entry)).status, 400)
  await call('POST', '/api/transactions', entry)
  const row = (await call('GET', '/api/transactions?q=coffee')).json.rows[0]
  await call('PATCH', `/api/transactions/${row.id}`, { ...entry, amount: -700, description: 'Lunch' })
  assert.equal((await call('GET', '/api/transactions?q=lunch')).json.rows[0].amount, -700)
})

test('a backup restores exactly, and a damaged one changes nothing', async () => {
  const a = fresh(), b = fresh()
  fillDemo(a.db)
  const { exportedOn, ...saved } = (await a.call('GET', '/api/export')).json
  assert.equal((await b.call('POST', '/api/restore', saved)).status, 200)
  assert.deepEqual((await b.call('GET', '/api/export')).json, { exportedOn, ...saved })
  const broken = { ...saved, transactions: [{ ...saved.transactions[0], account_id: 999 }] }
  assert.equal((await b.call('POST', '/api/restore', broken)).status, 400)
  assert.deepEqual((await b.call('GET', '/api/export')).json, { exportedOn, ...saved })
})

test('an April to March year picks up the right months', async () => {
  const { call } = fresh()
  await call('POST', '/api/import', { text: 'Date,Account,Description,Amount\n2026-03-31,Bank,Before,-10\n2026-04-01,Bank,First,-20\n2027-03-31,Bank,Last,-30\n2027-04-01,Bank,After,-40' })
  const y = (await call('GET', '/api/year/2026?first=4')).json
  assert.equal(y.label, '2026-27')
  assert.equal(y.months.reduce((s: number, m: any) => s + m.spend, 0), 5000)
})

test('repeating charges are sorted into groups, and a choice made by hand stays through a backup', async () => {
  const a = fresh(), b = fresh()
  fillDemo(a.db)
  const group = async (call: typeof a.call, merchant: string) => (await call('GET', '/api/apps')).json.find((r: any) => r.merchant === merchant)?.group
  assert.deepEqual([await group(a.call, 'Netflix'), await group(a.call, 'Airtel'), await group(a.call, 'Index Fund SIP')], ['subscription', 'bill', 'sip'])
  assert.equal((await a.call('PUT', '/api/repeating', { merchant: 'Airtel', group: 'x'.repeat(41) })).status, 400)
  await a.call('PUT', '/api/repeating', { merchant: 'Airtel', group: 'subscription' })
  assert.equal((await b.call('POST', '/api/restore', (await a.call('GET', '/api/export')).json)).status, 200)
  assert.equal(await group(b.call, 'Airtel'), 'subscription')
})

test('a group can have any name, is picked from the name when none is given, and keeps its entries when renamed', async () => {
  const a = fresh(), b = fresh()
  const pay = (name: string, group?: string) => a.call('POST', '/api/planned', { name, group, amount: 100000, every: 'month', dueOn: addDays(today(), 1) })
  const rows = async (call: typeof a.call) => (await call('GET', '/api/setup')).json.planned.map((p: any) => [p.name, p.group, p.label])
  await pay('Lotus Fund')
  await pay('Netflix')
  await pay('School fees', 'Kids')
  await pay('Kite SIP', 'kids')
  assert.deepEqual(await rows(a.call), [['Lotus Fund', 'sip', 'SIPs'], ['Netflix', 'subscription', 'Subscriptions'], ['School fees', 'bill', 'Kids'], ['Kite SIP', 'sip', 'Kids']])

  assert.equal((await a.call('PUT', '/api/groups', { from: 'Kids', to: 'sips' })).status, 400)
  assert.equal((await a.call('PUT', '/api/groups', { from: 'Nobody', to: 'Someone' })).status, 400)
  await a.call('PUT', '/api/groups', { from: 'Kids', to: 'Children' })
  await a.call('PUT', '/api/groups', { from: 'SIPs', to: 'Future' })
  // A payment stays money put away when it goes to a group of its own.
  await a.call('PUT', '/api/planned/1', { name: 'Lotus', group: 'Mine', amount: 100000, every: 'month', dueOn: addDays(today(), 1) })
  await pay('Peepal Fund')
  const now = [['Lotus', 'sip', 'Mine'], ['Netflix', 'subscription', 'Subscriptions'], ['School fees', 'bill', 'Children'], ['Kite SIP', 'sip', 'Children'], ['Peepal Fund', 'sip', 'Future']]
  assert.deepEqual(await rows(a.call), now)
  assert.equal((await b.call('POST', '/api/restore', (await a.call('GET', '/api/export')).json)).status, 200)
  assert.deepEqual(await rows(b.call), now)
  assert.deepEqual((await b.call('GET', '/api/setup')).json.groups, ['Subscriptions', 'Rent and bills', 'Future', 'Children', 'Mine'])

  // The name a person gave wins over the built-in word for another group.
  await a.call('PUT', '/api/groups', { from: 'Future', to: 'Bill' })
  await pay('Banyan Fund', 'Bill')
  assert.deepEqual((await rows(a.call)).at(-1), ['Banyan Fund', 'sip', 'Bill'])
})

test('demo data fills every screen', async () => {
  const { db, call } = fresh()
  fillDemo(db)
  const setup = (await call('GET', '/api/setup')).json
  assert.equal(setup.accounts.length, 4)
  assert.ok((await call('GET', '/api/apps')).json.some((a: any) => a.merchant === 'Netflix' && a.active))
  const m: MonthView = (await call('GET', `/api/month/${setup.months.at(-2)}`)).json
  assert.ok(setup.dues.length >= 4 && m.totals.left > 0 && m.hiddenCardSpend === 0)
})

test('the bank line follows known accounts only, and ends on their real balance', async () => {
  const { call } = fresh()
  await call('POST', '/api/import', { text: 'Date,Account,Description,Amount\n2026-10-30,Bank,Before,-100\n2026-11-02,Bank,Pay,500\n2026-11-02,Bank,Tea,-20\n2026-11-03,Other,Hidden,-900' })
  assert.deepEqual((await call('GET', '/api/month/2026-11')).json.bank, [])
  const { id } = (await call('GET', '/api/setup')).json.accounts.find((a: any) => a.name === 'Bank')
  await call('PUT', `/api/accounts/${id}`, { name: 'Bank', kind: 'bank', openingBalance: 100000 })
  const { bank } = (await call('GET', '/api/month/2026-11')).json
  assert.equal(bank.length, 30)
  assert.deepEqual([bank[0].balance, bank[1], bank[29].balance], [90000, { balance: 138000, in: 50000, out: 2000, top: 'Pay' }, 138000])
})

test('card fee, rewards and yearly limits follow the card year', async () => {
  const { call } = fresh()
  await call('POST', '/api/accounts', { name: 'Card', kind: 'card' })
  await call('POST', '/api/accounts', { name: 'Bank', kind: 'bank' })
  const now = today(), spend = (date: string, amount: number) => call('POST', '/api/transactions', { accountId: 1, date, amount, description: 'Shop' })
  await spend(addDays(now, -20), -500000)
  await spend(addDays(now, -5), -100000)
  assert.equal((await call('PUT', '/api/accounts/2/terms', { fee: 100 })).status, 404)
  assert.equal((await call('PUT', '/api/accounts/1/terms', { back: 'lots' })).status, 400)
  await call('PUT', '/api/accounts/1/terms', { fee: 99900, feeOn: addDays(now, -10), waiver: 10000000, back: 1.5 })
  await call('POST', '/api/accounts/1/points', { side: 'good', text: 'Lounge', perYear: 4 })
  await call('POST', '/api/card_points/1/uses', {})
  await call('POST', '/api/card_points/1/uses', {})
  await call('DELETE', '/api/card_points/1/uses')
  const [card] = (await call('GET', '/api/setup')).json.cards
  assert.deepEqual([card.fee, card.waiver, card.back, card.spent, card.from], [99900, 10000000, 1.5, 100000, addDays(now, -10)])
  assert.deepEqual(card.points, [{ id: 1, side: 'good', text: 'Lounge', perYear: 4, used: 1 }])
})

test('a backup and a ledger file from version 1 still open', async () => {
  const a = fresh(), b = fresh()
  fillDemo(a.db)
  const { card_terms, card_points, card_uses, policies, planned, ...old } = (await a.call('GET', '/api/export')).json
  assert.equal((await b.call('POST', '/api/restore', { ...old, version: 1 })).status, 200)
  assert.equal((await b.call('GET', '/api/setup')).json.accounts.length, 4)
  assert.equal((await b.call('POST', '/api/restore', old)).status, 400)

  const path = join(mkdtempSync(join(tmpdir(), 'bahi-')), 'old.db')
  const first = openLedger(path)
  first.exec("ALTER TABLE loans DROP COLUMN why; ALTER TABLE loans DROP COLUMN terms; ALTER TABLE categories DROP COLUMN early; ALTER TABLE categories DROP COLUMN icon; INSERT INTO loans (name, direction, principal, first_due) VALUES ('Old loan', 'lent', 100, '2026-01-01'); DROP TABLE card_uses; DROP TABLE card_points; DROP TABLE card_terms; DROP TABLE policies; DROP TABLE repeating; DROP TABLE inbox; DROP TABLE planned; DROP TABLE group_names; INSERT INTO accounts (name, kind) VALUES ('Old card', 'card'); PRAGMA user_version = 1")
  first.close()
  const again = openLedger(path)
  assert.equal(again.prepare('SELECT count(*) AS n FROM accounts').get()!.n, 1)
  assert.equal(again.prepare('PRAGMA user_version').get()!.user_version, 14)
  assert.equal(again.prepare('SELECT why FROM loans').get()!.why, null)
  again.close()
})

test('a premium is due once, moves on when paid, and is not counted twice with its autopay', async () => {
  const { call } = fresh()
  const now = today(), due = addDays(now, 4)
  await call('POST', '/api/accounts', { name: 'Bank', kind: 'bank' })
  for (const back of [1, 2, 3, 4]) await call('POST', '/api/transactions', { accountId: 1, date: addMonthsToDate(due, -back), amount: -120000, description: 'Banyan Life' })
  const policy = { kind: 'life', name: 'Term plan', premium: 120000, every: 'month', dueOn: due }
  assert.deepEqual((await call('GET', '/api/setup')).json.dues.map((d: any) => d.kind), ['app'])
  await call('POST', '/api/policies', policy)
  assert.deepEqual((await call('GET', '/api/setup')).json.dues.map((d: any) => [d.kind, d.date, d.amount]), [['policy', due, 120000]])
  assert.equal((await call('POST', '/api/policies/1/paid', { dueOn: due })).status, 200)
  assert.equal((await call('POST', '/api/policies/1/paid', { dueOn: due })).status, 400)
  assert.equal((await call('GET', '/api/setup')).json.policies[0].dueOn, addMonthsToDate(due, 1))
  await call('PUT', '/api/policies/1', { ...policy, every: 'once' })
  await call('POST', '/api/policies/1/paid', { dueOn: due })
  assert.equal((await call('GET', '/api/setup')).json.policies[0].dueOn, null)
  assert.equal((await call('POST', '/api/policies', { ...policy, kind: 'pet' })).status, 400)
  assert.equal((await call('GET', '/api/setup')).json.policies[0].whose, 'mine', 'a policy that does not say counts as mine')
  await call('PUT', '/api/policies/1', { ...policy, whose: 'family', nominee: 'Ma' })
  assert.deepEqual((({ whose, nominee }) => [whose, nominee])((await call('GET', '/api/setup')).json.policies[0]), ['family', 'Ma'])
  assert.equal((await call('PUT', '/api/policies/1', { ...policy, whose: 'neighbour' })).status, 400)
})

test('a planned payment is due until it is paid by hand or shows up in a statement', async () => {
  const { call } = fresh()
  const now = today(), due = addDays(now, 1)
  const dues = async () => (await call('GET', '/api/setup')).json.dues.map((d: any) => [d.name, d.group, d.date])
  await call('POST', '/api/accounts', { name: 'Bank', kind: 'bank' })
  const sip = { group: 'sip', amount: 200000, every: 'month', dueOn: due, accountId: 1 }
  for (const name of ['Lotus Fund', 'Kite Fund']) assert.equal((await call('POST', '/api/planned', { ...sip, name })).status, 200)
  await call('POST', '/api/planned', { name: 'Rent', group: 'bill', amount: 1000000, every: 'month', dueOn: due })
  const next = addMonthsToDate(due, 1), soon = (rows: [string, string, string][]) => rows.filter((r) => r[2] <= addDays(now, 31))
  assert.deepEqual(await dues(), [['Lotus Fund', 'sip', due], ['Kite Fund', 'sip', due], ['Rent', 'bill', due]])

  // One entry pays one of two SIPs at the same price, and the other stays due.
  await call('POST', '/api/transactions', { accountId: 1, date: now, amount: -200000, description: 'Fund house' })
  assert.deepEqual((await dues()).filter((d: string[]) => d[2] === due).map((d: string[]) => d[0]), ['Kite Fund', 'Rent'])

  assert.equal((await call('POST', '/api/planned/3/paid', { dueOn: due })).status, 200)
  assert.equal((await call('POST', '/api/planned/3/paid', { dueOn: due })).status, 400)
  assert.deepEqual((await dues()).filter((d: string[]) => d[0] === 'Rent'), soon([['Rent', 'bill', next]]))
  assert.equal((await call('POST', '/api/planned', { ...sip, name: 'Odd', every: 'day' })).status, 400)
})

test('a planned payment that is also found in statements counts once, and rent saved as insurance can be moved', async () => {
  const { call } = fresh()
  const now = today(), due = addDays(now, 4)
  await call('POST', '/api/accounts', { name: 'Bank', kind: 'bank' })
  for (const back of [1, 2, 3, 4]) await call('POST', '/api/transactions', { accountId: 1, date: addMonthsToDate(due, -back), amount: -900000, description: 'Lakeview Homes' })
  await call('POST', '/api/policies', { kind: 'other', name: 'Rent', premium: 900000, every: 'month', dueOn: due, note: 'To the owner' })
  assert.equal((await call('POST', '/api/policies/1/move', { group: 'bill' })).status, 200)
  const { policies, planned } = (await call('GET', '/api/setup')).json
  assert.deepEqual([policies.length, planned[0].name, planned[0].group, planned[0].dueOn, planned[0].note], [0, 'Rent', 'bill', due, 'To the owner'])
  assert.deepEqual((await call('GET', '/api/setup')).json.dues.map((d: any) => [d.name, d.kind]), [['Rent', 'planned']])
  assert.equal((await call('POST', '/api/policies/1/move', { group: 'bill' })).status, 404)
})

test('a category can be added, merged into another with its entries and rules, and deleted', async () => {
  const { db, call } = fresh()
  const named = async (name: string) => (await call('GET', '/api/setup')).json.categories.find((c: any) => c.name === name)
  const held = (table: string) => db.prepare(`SELECT category_id AS id FROM ${table}`).all().map((r) => r.id)
  await call('POST', '/api/accounts', { name: 'Bank', kind: 'bank' })
  for (const name of ['Tea', 'Snacks']) assert.equal((await call('POST', '/api/categories', { name, kind: 'spend', monthlyLimit: 50000 })).status, 200)
  assert.equal((await call('POST', '/api/categories', { name: 'Tea', kind: 'spend' })).status, 400)
  const tea = await named('Tea'), snacks = await named('Snacks')
  assert.equal(tea.monthlyLimit, 50000)
  await call('POST', '/api/transactions', { accountId: 1, date: today(), amount: -2000, description: 'Corner Stall', categoryId: tea.id })
  db.prepare('INSERT INTO rules (merchant, category_id) VALUES (?, ?)').run('Corner Stall', tea.id)

  assert.equal((await call('POST', `/api/categories/${tea.id}/merge`, { into: tea.id })).status, 400)
  assert.equal((await call('POST', `/api/categories/${tea.id}/merge`, { into: 9999 })).status, 400)
  assert.deepEqual([held('transactions'), held('rules')], [[tea.id], [tea.id]])
  assert.equal((await call('POST', `/api/categories/${tea.id}/merge`, { into: snacks.id })).status, 200)
  assert.equal(await named('Tea'), undefined)
  assert.deepEqual([held('transactions'), held('rules')], [[snacks.id], [snacks.id]])

  assert.equal((await call('DELETE', `/api/categories/${snacks.id}`)).status, 200)
  assert.equal(await named('Snacks'), undefined)
  assert.deepEqual([held('transactions'), held('rules')], [[null], []])
  assert.equal((await call('DELETE', `/api/categories/${snacks.id}`)).status, 404)
})

test('a bill can be marked as paid, marked as not paid again, and deleted', async () => {
  const { call } = fresh()
  const bills = async () => (await call('GET', '/api/setup')).json.bills
  await call('POST', '/api/accounts', { name: 'Card', kind: 'card' })
  await call('POST', '/api/bills', { accountId: 1, dueDate: addDays(today(), 5), total: 300000 })
  const [{ id, paidOn }] = await bills()
  assert.equal(paidOn, null)
  await call('PATCH', `/api/bills/${id}`, { paid: true })
  assert.equal((await bills())[0].paidOn, today())
  await call('PATCH', `/api/bills/${id}`, { paid: false })
  assert.equal((await bills())[0].paidOn, null)
  assert.equal((await call('DELETE', `/api/bills/${id}`)).status, 200)
  assert.deepEqual(await bills(), [])
  assert.equal((await call('PATCH', `/api/bills/${id}`, { paid: true })).status, 404)
})

test('a payment on a loan can be written down and taken out, and goes when the loan is deleted', async () => {
  const { db, call } = fresh()
  const loan = async () => (await call('GET', '/api/setup')).json.loans[0]
  await call('POST', '/api/loans', { name: 'Ravi', direction: 'lent', principal: 500000, firstDue: today() })
  const pay = (amount: number) => call('POST', '/api/loans/1/payments', { date: today(), amount })
  assert.equal((await pay(200000)).status, 200)
  assert.equal((await pay(100000)).status, 200)
  assert.equal((await pay(-1)).status, 400)
  assert.equal((await call('POST', '/api/loans/9/payments', { date: today(), amount: 100 })).status, 400)
  const { payments } = await loan()
  assert.deepEqual(payments.map((p: any) => [p.date, p.amount]), [[today(), 200000], [today(), 100000]])
  assert.equal((await call('DELETE', `/api/loan_payments/${payments[0].id}`)).status, 200)
  assert.deepEqual((await loan()).payments.map((p: any) => p.amount), [100000])
  await call('DELETE', '/api/loans/1')
  assert.equal(await loan(), undefined)
  assert.equal(db.prepare('SELECT count(*) AS n FROM loan_payments').get()!.n, 0)
})
