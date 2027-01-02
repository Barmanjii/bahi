import assert from 'node:assert/strict'
import { test } from 'node:test'
import { messagesIn, readMail, referenceIn } from '../server/mail.ts'
import { merchantOf } from '../shared/merchant.ts'
import { readAmount } from '../shared/read.ts'

const read = (text: string, subject = 'Alert') => readMail({ subject, date: '2026-12-13', text })
const entry = (amount: number, description: string, date = '2026-12-12', last4 = '4821') => ({ kind: 'entry', last4, date, amount, description })

// The wordings follow what Indian banks send. Names, digits and amounts are made up.
const ALERTS: [string, ReturnType<typeof entry>][] = [
  ['Dear Customer,\n\nRs.500.00 is debited from your Neem Bank Credit Card ending 4821 towards DOSA CORNER on 12 Dec, 2026 at 10:11:12.\n\nIf you did not do this, call us. Never share your OTP.', entry(-50000, 'DOSA CORNER')],
  ['Thank you for using your Neem Bank Credit Card ending 4821 for Rs 1,250.50 at FRESH BASKET on 12-12-2026 10:11:12.', entry(-125050, 'FRESH BASKET')],
  ['Rs.340.00 has been debited from account 4821 to VPA dosa@okbank DOSA CORNER on 12-12-26. Your UPI transaction reference number is 612345678901.', entry(-34000, 'DOSA CORNER')],
  ['Rs. 900.00 is successfully credited to your account **4821 by VPA ma.home@okbank MA on 12-12-26.', entry(90000, 'MA')],
  ['Your Neem Bank Credit Card XX4821 has been used for a transaction of INR 2,000.00 on Dec 12, 2026 at 10:11:12. Info: CARE PHARMACY. The Available Credit Limit on your card is INR 90,000.00 and Total Credit Limit is INR 1,50,000.00.', entry(-200000, 'CARE PHARMACY')],
  ['Rs.500.00 spent on your Neem Credit Card ending 4821 at CHAI POINT on 12/12/26. Trxn. not done by you? Report it.', entry(-50000, 'CHAI POINT')],
  ['INR 75.00 spent on your Neem Bank credit card ending XX4821 at CHAI\nPOINT on 12 DEC 2026 at 10:11 AM IST. Avbl Limit: INR 100000', entry(-7500, 'CHAI POINT')],
  ['Transaction Amount: INR 499\n\nMerchant Name: NETFLIX\n\nNeem Bank Credit Card No. XX4821\n\nDate & Time: 12-12-2026, 10:11:12 IST\n\nThe amount above was spent on your card.', entry(-49900, 'NETFLIX')],
  ['Your A/c no. XX4821 has been debited with INR 60.00 on 12-12-2026 at 10:11:12 IST by UPI/P2M/612345678901/CITY METRO.', entry(-6000, 'UPI/P2M/612345678901/CITY METRO')],
  ['Dear Customer, Acct XX4821 debited for Rs 120.00 on 12-Dec-26; GREEN LEAF MART credited. UPI:612345678901.', entry(-12000, 'GREEN LEAF MART')],
  ['We have received a payment of Rs 5,000.00 towards your Neem Bank Credit Card ending 4821 on 12-12-2026.', entry(500000, 'PAYMENT RECEIVED')],
  ['A refund of Rs 799.00 from MYNTRA has been credited to your card ending 4821.', entry(79900, 'MYNTRA', '2026-12-13')],
  ['Neem Bank Savings Account XX821 is debited for Rs 4,321.00 on 12-Dec-26 at 10:11:12 for payment to Corner Store from UPI App. UPI Ref. No.: 612345678901. Call 18001234567 for dispute.', entry(-432100, 'Corner Store', '2026-12-12', '821')],
]

test('alerts in the wordings that banks use are read', () => {
  for (const [text, expected] of ALERTS) assert.deepEqual(read(text), expected, text)
})

test('the UPI reference is found, and other long numbers are not taken for it', () => {
  for (const text of ['UPI Ref. No.: 612345678901. Call 18001234567', 'UPI:612345678901', 'by UPI/P2M/612345678901/CITY METRO', 'Your UPI transaction reference number is 612345678901.']) assert.equal(referenceIn(text), '612345678901', text)
  for (const text of ['Ref 6123456789012345', 'Call 180012345678', 'card 5299 XXXX XXXX 4821']) assert.equal(referenceIn(text), null, text)
})

test('a statement mail gives the bill', () => {
  const text = 'Your statement for card 5299 XXXX XXXX 4821 is ready.\n\nTotal Amount Due: Rs. 12,340.50\n\nMinimum Amount Due: Rs. 620.00\n\nPayment Due Date: 02/01/2027'
  assert.deepEqual(read(text, 'Your credit card statement'), { kind: 'bill', last4: '4821', total: 1234050, minimum: 62000, dueOn: '2027-01-02' })
  assert.deepEqual(read('The statement for your card ending 4821 is attached. Open it with your password.', 'Your credit card statement'), { kind: 'unread', last4: '4821' })
})

test('mails about money that did not move are left out', () => {
  for (const text of [
    '123456 is your OTP for a transaction of Rs 500.00 at MYNTRA spent on card ending 4821.',
    'Your transaction of Rs 500.00 at MYNTRA on card ending 4821 was declined, and nothing was debited.',
    'Rs 649.00 will be debited from your card ending 4821 for NETFLIX on 15-12-2026.',
    'Get up to Rs 500 credited as cashback on your card ending 4821 when you shop this week.',
    'Your new debit card is on its way.',
  ]) assert.equal(read(text), null, text)
})

test('an amount with a wording it does not know is kept for the person to see', () => {
  assert.deepEqual(read('Rs 500.00 debited from your card ending 4821.'), { kind: 'unread', last4: '4821' })
})

test('a date far from the day of the mail is not taken as the day of the payment', () => {
  assert.deepEqual(read('Rs.500.00 spent on your card ending 4821 at CHAI POINT. Card valid since 12-12-2020.'), entry(-50000, 'CHAI POINT', '2026-12-13'))
})

test('several messages pasted together are read one by one', () => {
  const sms = (amount: string, who: string) => `Neem Bank Savings Account XX821 is debited for Rs ${amount} on 02-Nov-26 at 10:11:12 for payment to ${who} from UPI App. UPI Ref. No.: 612345678901. Call 18001234567 for dispute.`
  const all = [sms('4,321.00', 'Corner Store'), sms('75.50', 'Chai Point')]
  for (const apart of ['\n\n', '\n']) assert.deepEqual(messagesIn(all.join(apart), '2026-12-13'), all)
  assert.deepEqual(readMail({ subject: '', date: '2026-12-13', text: all[0], pasted: true }), entry(-432100, 'Corner Store', '2026-11-02', '821'))
  const one = 'Dear Customer,\n\nRs 500.00 is debited from your card ending 4821 towards DOSA CORNER.\n\nThank you.'
  assert.deepEqual(messagesIn(one, '2026-12-13'), [one])
})

test('a mail made to be slow to read does not hold up the app', () => {
  const start = performance.now()
  for (const piece of ['(', '@', ':', 'a@']) read(`Rs 10.00 debited from your card ending 4821 towards ${piece.repeat(20_000 / piece.length)}x`)
  readAmount(`${'1'.repeat(20_000)}x`)
  merchantOf(`${' '.repeat(20_000)}x`)
  // This took over two seconds before long names were left alone, and takes a few milliseconds now.
  assert.ok(performance.now() - start < 500, `took ${Math.round(performance.now() - start)} ms`)
})
