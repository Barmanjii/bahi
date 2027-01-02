import { daysBetween } from '../shared/dates.ts'
import { readAmount, readDate } from '../shared/read.ts'

/** One mail as plain text. A blank line ends a block, such as a table row or a paragraph. */
export interface Mail { id: string; from: string; subject: string; date: string; text: string; proven?: boolean; pasted?: boolean; box?: string }
/** What a bank's mail says. `unread` is about money but has a wording this file does not know. */
export type Reading =
  | { kind: 'entry'; last4: string | null; date: string; amount: number; description: string }
  | { kind: 'bill'; last4: string | null; total: number; minimum: number | null; dueOn: string }
  | { kind: 'unread'; last4: string | null }

/** Who a bank's mail comes from. Only banks can have an address that ends in bank.in. The others are older addresses and card companies. */
export const SENDERS = ['bank.in', 'hdfcbank.net', 'hdfcbank.com', 'icicibank.com', 'axisbank.com', 'sbi.co.in', 'sbicard.com', 'kotak.com', 'idfcfirstbank.com', 'indusind.com', 'yesbank.in',
  'rblbank.com', 'aubank.in', 'federalbank.co.in', 'bobcard.in', 'bankofbaroda.com', 'canarabank.com', 'pnb.co.in', 'unionbankofindia.com', 'hsbc.co.in', 'sc.com', 'americanexpress.com', 'getonecard.app']

/** True when an address belongs to a bank or a card company. */
export const fromBank = (address: string) => SENDERS.some((s) => new RegExp(`[@.]${s.replaceAll('.', '\\.')}$`, 'i').test(address))

const NAMED: Record<string, string> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", rupee: '₹' }
/** The words of an HTML page, with a blank line after each paragraph or table row. */
function wordsOf(html: string): string {
  const [first, ...pieces] = html.replace(/\s+/g, ' ').split('<')
  let out = first, until = ''
  // Each piece starts inside a tag. Styles, scripts and comments are skipped up to where they close.
  for (const piece of pieces) {
    if (until) {
      const end = piece.toLowerCase().indexOf(until)
      if (end < 0) continue
      out += ` ${piece.slice(piece.indexOf('>', end) + 1)}`
      until = ''
      continue
    }
    if (piece.startsWith('!--')) {
      const end = piece.indexOf('-->')
      if (end < 0) until = '-->'
      else out += piece.slice(end + 3)
      continue
    }
    const close = piece.indexOf('>'), tag = piece.match(/^\/?[a-z]+\d?/i)?.[0].toLowerCase() ?? ''
    if (tag === 'style' || tag === 'script' || tag === 'head') { until = `/${tag}`; continue }
    out += /^\/(?:p|div|tr|table|li|h\d)$/.test(tag) ? '\n\n' : tag === 'br' ? '\n' : ' '
    out += close < 0 ? '' : piece.slice(close + 1)
  }
  return out
}

/** Turns the body of a mail into plain text where a blank line ends each paragraph or table row. */
export function textOf(body: string, html: boolean): string {
  const text = !html ? body : wordsOf(body.slice(0, 500_000))
    .replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w+));/gi, (all, ten, hex, name) => (name ? NAMED[name.toLowerCase()] ?? all : String.fromCodePoint(Math.min(0x10ffff, ten ? Number(ten) : parseInt(hex, 16)))))
  return text.replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').slice(0, 20_000)
}

const RUPEES = String.raw`(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?)`
const OUT = /\b(?:spent|debited|debit of|used (?:for|at)|using your|withdrawn|charged|sent|purchase of|paid (?:to|at|from|using))\b/i
const IN = /\b(?:credited|received|refund(?:ed)?|reversed|deposited)\b/i
/** Mails that name an amount without any money having moved. */
const NOT_YET = /\b(?:otp|one.?time password|verification code|declined|unsuccessful|failed|could not be|not been processed|will be (?:auto.?)?(?:debited|charged|deducted)|is due for|upcoming|scheduled for|request(?:ed|ing)? (?:for )?(?:money|payment)|pre.?approved|cashback up ?to|(?:get|win|earn) (?:up ?to|flat))\b/i

/** The last four digits of the card or account that the text is about. */
function lastFour(text: string): string | null {
  const whole = text.match(/\b\d{4}[\s-]?[\dx*•]{4}[\s-]?[x*•]{4}[\s-]?(\d{4})\b/i)
  if (whole) return whole[1]
  for (const m of text.matchAll(/(?:\bcard|\baccount|\ba\/c|\bacct?|\bending)\b([^\d\n]{0,30}?)(\d{3,6})(?![\d,.]*\d)/gi)) {
    // Some banks show only three digits, and always after a mask.
    if (!/\b(?:rs|inr|on|at|for)\b|₹/i.test(m[1]) && (m[2].length > 3 || /[x*•]$/i.test(m[1]))) return m[2].slice(-4)
  }
  return null
}

const DATES = /\b(\d{4}-\d\d-\d\d|\d{1,2}[-/. ](?:\d{1,2}|[a-z]{3,9})[-/., ]+(?:\d{4}|\d\d))\b|\b([a-z]{3,9}) (\d{1,2}),? (\d{4})\b/gi
/** Real dates in the text, in order. */
const datesIn = (text: string) => [...text.matchAll(DATES)].map((m) => readDate(m[1] ?? `${m[3]} ${m[2]} ${m[4]}`)).filter((d) => d !== null)

const amountAfter = (text: string, label: RegExp) => {
  const m = text.match(new RegExp(`(?:${label.source})[^\\d₹]{0,40}?(?:${RUPEES}|([\\d,]+\\.\\d\\d)\\b)`, 'i'))
  return m ? readAmount(m[1] ?? m[2]) : null
}

function readBill(text: string, last4: string | null, on: string): Reading | null {
  const total = amountAfter(text, /total (?:payment |amount |outstanding )?(?:amount )?due|statement balance/)
  const after = text.match(/(?:payment due date|due date|due on|due by|pay by)(.{0,60})/is)
  const dueOn = after && datesIn(after[1])[0]
  if (!total || total < 0 || !dueOn || Math.abs(daysBetween(on, dueOn)) > 60) return null
  return { kind: 'bill', last4, total, minimum: amountAfter(text, /minimum (?:payment |amount )?(?:amount )?due/), dueOn }
}

/** A name that could be a shop or a person, rather than more of the bank's own wording. */
function tidy(name: string): string | null {
  // No shop has a name this long, and cleaning up a mail that is one long line would hold up everybody else.
  if (name.length > 200) return null
  const clean = name.replace(/^vpa\s+/i, '').replace(/^\S+@\S+\s+(?=\S)/, '').replace(/^(\S+)@\S+$/, '$1').replace(/[(),;:\s]+$/, '').replace(/^["'(\s]+/, '').trim()
  if (!/[a-z]/i.test(clean) || clean.length > 80) return null
  return /^(?:your|you|the|a\/c|account|card|our|this|rs\b|inr\b|₹|any|be\b|upi transaction|transaction|\d{1,2}[:.]\d\d|\d{1,2}[-/ ](?:\d|[a-z]{3}))/i.test(clean) ? null : clean
}

function nameIn(sentence: string, whole: string, out: boolean): string | null {
  for (const label of [/merchant(?: name)?\s*:?\s*([^\n]+)/i, /(?:transaction )?info(?:rmation)?\s*:\s*([^\n]+?)(?:\.\s|\n|\.?$)/i]) {
    const found = whole.match(label)
    const name = found && tidy(found[1])
    if (name) return name
  }
  const credited = out && sentence.match(/[;,] ?([^;,]+?) credited\b/i)
  if (credited && tidy(credited[1])) return tidy(credited[1])
  const words = out ? ['towards', 'at', 'to', 'for', 'by'] : ['from', 'by', 'at', 'for', 'towards']
  for (const word of words) {
    for (const m of sentence.matchAll(new RegExp(`\\b${word}\\s+(.+?)(?=\\s+(?:on|dated|at \\d|via|using|with|through|ref|has|is|was|from your|from upi|to your)\\b|[.,;](?:\\s|$)|$)`, 'gi'))) {
      const name = tidy(m[1])
      if (name) return name
    }
  }
  return null
}

/** Reads a bank's alert or bill mail. Null when it is not about money that moved or a bill. */
export function readMail(mail: Pick<Mail, 'subject' | 'date' | 'text' | 'pasted'>): Reading | null {
  if (NOT_YET.test(mail.subject)) return null
  const text = mail.text.replace(/\r/g, '').replace(/[ \t\u00a0\u200b]+/g, ' ')
  const last4 = lastFour(text) ?? lastFour(mail.subject)
  const bill = readBill(text, last4, mail.date)
  if (bill) return bill
  if (/\bstatement\b/i.test(mail.subject)) return { kind: 'unread', last4 }

  // Plain text mails wrap long lines, so only a blank line or a full stop ends a sentence.
  const sentences = text.split(/\n\s*\n/).flatMap((block) => block.replace(/\n/g, ' ').split(/(?<!\b(?:rs|no|mr|ms|mrs|dr|ltd|pvt|ref|st))[.!?]\s+(?=[A-Z])/i)).map((s) => s.trim())
  const amount = new RegExp(RUPEES, 'i')
  const told = sentences.find((s) => amount.test(s) && (OUT.test(s) || IN.test(s)))
  if (told && NOT_YET.test(told)) return null
  const labelled = told ? null : amountAfter(text, /(?:transaction )?amount/)
  const paise = told ? readAmount(told.match(amount)![1]) : labelled
  if (!paise) return null
  if (!last4) return null
  const about = told ?? `${mail.subject} ${text}`
  const went = about.search(OUT), came = about.search(IN)
  if (went < 0 && came < 0) return { kind: 'unread', last4 }
  const out = went >= 0 && (came < 0 || went < came)
  // A message can be pasted long after it came, so the sentence that tells of the payment may hold an older date.
  const near = (mail.pasted ? datesIn(told ?? '') : []).find((d) => d <= mail.date && daysBetween(d, mail.date) <= 366) ?? [...datesIn(told ?? ''), ...datesIn(text)].find((d) => Math.abs(daysBetween(d, mail.date)) <= 7)
  const description = nameIn(told ?? '', text, out) ?? (!out && /\bpayment\b/i.test(about) && /\bcard\b/i.test(about) ? 'PAYMENT RECEIVED' : null)
  if (!description) return { kind: 'unread', last4 }
  return { kind: 'entry', last4, date: near ?? mail.date, amount: out ? -paise : paise, description: description.slice(0, 200) }
}

/** The 12 digit number that UPI gives a payment. A bank's mail and its SMS carry the same one. */
export const referenceIn = (text: string) => text.match(/\b(?:upi|ref|reference|rrn)\b[^\n]{0,40}?(?<!\d)(\d{12})(?!\d)/i)?.[1] ?? null

/** Splits pasted text into messages, when more than one of them tells of a payment and its account. Otherwise it is one mail. */
export function messagesIn(text: string, date: string): string[] {
  for (const apart of [/\n\s*\n/, /\n/]) {
    const parts = text.split(apart).map((t) => ({ text: t.trim(), found: readMail({ subject: '', date, text: t, pasted: true }) })).filter((p) => p.found)
    if (parts.filter((p) => p.found!.kind === 'entry' && p.found!.last4).length > 1) return parts.map((p) => p.text)
  }
  return [text]
}
