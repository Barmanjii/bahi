import assert from 'node:assert/strict'
import { test } from 'node:test'
import { asCsv, readPdf } from '../shared/pdf.ts'
import type { Piece } from '../shared/pdf.ts'
import { readStatement } from '../server/importer.ts'

/** A page from lines of text and where each starts. Amounts in a column end at the same place, as banks print them. */
const page = (...lines: [string, number][][]): Piece[] => lines.flatMap((line, i) => line.map(([text, x]) => {
  const width = text.length * 5
  return { text, width, x: /\.\d\d$/.test(text) && x > 300 ? x - width : x, y: 800 - i * 14 }
}))
const HEAD: [string, number][] = [['Date', 40], ['Narration', 110], ['Withdrawal Amt.', 380], ['Deposit Amt.', 460], ['Balance', 540]]
const entries: [string, number][][] = [
  [['02/11/26', 40], ['UPI/DOSA CORNER', 110], ['250.00', 440], ['49,750.00', 580]],
  [['PAYMENT FROM PHONE', 110]],
  [['03/11/26', 40], ['ACME SALARY', 110], ['03/11/26', 300], ['90,000.00', 520], ['1,39,750.00', 580]],
  [['05/11/26', 40], ['HOME LOAN EMI', 110], ['8,000.00', 440], ['1,31,750.00', 580]],
]

test('a bank statement in columns is read and checked against its balance', () => {
  const { rows, wrong } = readPdf([page([['NEEM BANK', 40]], HEAD, [['Opening balance', 110], ['50,000.00', 580]], ...entries, [['Closing balance', 40], ['1,31,750.00', 580]])])
  assert.equal(wrong, 0)
  assert.deepEqual(rows, [
    { date: '2026-11-02', description: 'UPI/DOSA CORNER PAYMENT FROM PHONE', amount: -25000 },
    { date: '2026-11-03', description: 'ACME SALARY', amount: 9000000 }, { date: '2026-11-05', description: 'HOME LOAN EMI', amount: -800000 },
  ])
  assert.deepEqual(readStatement(asCsv(rows)).rows.map((r) => [r.date, r.description, r.amount]), rows.map((r) => [r.date, r.description, r.amount]))
})

test('the balance gives the direction when no columns are named, also with the newest first', () => {
  const newest = [entries[3], entries[2], entries[0]]
  assert.deepEqual(readPdf([page(...newest)]).rows.map((r) => r.amount), [-800000, 9000000, -25000])
})

test('an entry that is missing shows up as a balance that does not agree', () => {
  assert.equal(readPdf([page(HEAD, entries[0], entries[2], entries[3], [['08/11/26', 40], ['CITY METRO', 110], ['60.00', 440], ['1,31,000.00', 580]])]).wrong, 1)
})

test('a card statement marks payments with Cr or a plus, and has no balance', () => {
  for (const [paid, spent] of [['5,000.00 Cr', '60.00 Dr'], ['+ C 5,000.00', 'C 60.00'], ['5,000.00Cr', '60.00']]) {
    const { rows, wrong } = readPdf([page([['Payment Due Date', 40], ['28/12/2026', 140]], [['28/12/2026', 40], ['1,873.50', 440]],
      [['12 Nov 2026 | 10:11', 40], ['CHAI POINT', 160], [spent, 280]], [['13 Nov 2026', 40], ['PAYMENT, THANK YOU', 160], [paid, 280]], [['14 Nov 2026', 40], ['CLOUD BOOKS USD 10.00', 160], ['845.50', 440]])])
    assert.deepEqual(rows.map((r) => [r.description, r.amount]), [['CHAI POINT', -6000], ['PAYMENT, THANK YOU', 500000], ['CLOUD BOOKS USD', -84550]], paid)
    assert.equal(wrong, null)
  }
})

test('a page with no entries gives nothing', () => assert.deepEqual(readPdf([page([['Dear Customer', 40]]), []]), { rows: [], wrong: null }))
