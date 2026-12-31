import { readAmount, readDate } from './read.ts'

/** A piece of text on a page. `y` grows upwards, the way PDF counts it. */
export interface Piece { text: string; x: number; width: number; y: number }
export interface PdfRow { date: string; description: string; amount: number }
/** What a statement says. `wrong` counts entries that the running balance does not agree with, and is null when there is no balance to check against. */
export interface PdfStatement { rows: PdfRow[]; wrong: number | null }

interface Word { text: string; x: number; right: number }
interface Line { words: Word[]; y: number; page: number }
interface Money { value: number; sign: 1 | -1 | 0; x: number; right: number }
interface Found { date: string; description: string; monies: Money[]; page: number; y: number; from: number; to: number; extra: number }

/** Words by line, from top to bottom. A piece can hold a whole line, so it is cut into words whose places are worked out from its width. */
function linesOf(pages: Piece[][]): Line[] {
  return pages.flatMap((pieces, page) => {
    const lines: Line[] = []
    for (const p of pieces.filter((x) => x.text.trim()).sort((a, b) => b.y - a.y)) {
      const each = p.width / p.text.length
      const words = [...p.text.matchAll(/\S+/g)].map((m) => ({ text: m[0], x: p.x + m.index * each, right: p.x + (m.index + m[0].length) * each }))
      const last = lines.at(-1)
      if (last && last.y - p.y <= 3) last.words.push(...words)
      else lines.push({ words, y: p.y, page })
    }
    for (const l of lines) l.words.sort((a, b) => a.x - b.x)
    return lines
  })
}

/** A date at the start of some words, and how many words it takes. */
function dateAt(words: Word[], at: number): { date: string; size: number } | null {
  for (let size = 1; size <= 3 && at + size <= words.length; size++) {
    const date = readDate(words.slice(at, at + size).map((w) => w.text).join(' '))
    if (date) return { date, size }
  }
  return null
}

const AMOUNT = /^[₹`(+-]*(?:rs\.?|inr)?[+-]?\d[\d,]*\.\d\d\)?(cr|dr|c|d)?[+-]?\.?$/i
const MARK = /^[(]?(cr|dr|c|d)[).]?$/i
const CURRENCY = /^(?:₹|`|rs\.?|inr|c|[+-])$/i

/** The amounts on a line, with the sign that the bank printed beside each, and the words that are left. */
function moniesOf(words: Word[]): { monies: Money[]; rest: Word[] } {
  const monies: Money[] = [], used = new Set<number>()
  words.forEach((w, i) => {
    if (!AMOUNT.test(w.text)) return
    const value = Math.abs(readAmount(w.text.replace(/[₹`()+-]|rs\.?|inr|[cd]r?\.?$/gi, '')) ?? 0)
    used.add(i)
    let mark = w.text.match(/(cr|dr|c|d)\.?$/i)?.[1] ?? ''
    if (!mark && words[i + 1] && MARK.test(words[i + 1].text)) { mark = words[i + 1].text.replace(/[^a-z]/gi, ''); used.add(i + 1) }
    let before = w.text.match(/[+-]/)?.[0] ?? ''
    for (let k = i - 1; k >= 0 && !used.has(k) && CURRENCY.test(words[k].text); k--) { used.add(k); if (/[+-]/.test(words[k].text)) before = words[k].text }
    const sign = /^c/i.test(mark) || before === '+' ? 1 : /^d/i.test(mark) || before === '-' || /^\(/.test(w.text) ? -1 : 0
    monies.push({ value, sign, x: w.x, right: w.right })
  })
  return { monies, rest: words.filter((_, i) => !used.has(i)) }
}

/** Where the columns for money out and money in are, when a heading line has both. */
function columnsIn(words: Word[]): { out: number; in: number } | null {
  const text = words.map((w) => w.text).join(' ')
  if (!/\bdate\b/i.test(text)) return null
  const middle = (test: RegExp) => { const w = words.find((x) => test.test(x.text)); return w ? (w.x + w.right) / 2 : null }
  const out = middle(/withdraw|debit|^dr\b/i), into = middle(/deposit|credit|^cr\b/i)
  return out !== null && into !== null && Math.abs(out - into) > 10 ? { out, in: into } : null
}

const NOT_ENTRY = /^(?:opening|closing) balance|^(?:balance )?(?:brought|carried) forward|^b\/f\b|^c\/f\b|^(?:sub ?|grand )?total\b|^to\b/i

/** Works out the entries of a bank or card statement from where its words are on the page. */
export function readPdf(pages: Piece[][]): PdfStatement {
  const found: Found[] = []
  let columns: ReturnType<typeof columnsIn> = null, opening: number | null = null
  for (const line of linesOf(pages)) {
    columns = columnsIn(line.words) ?? columns
    // Some banks number the lines, so the date can also come second.
    const at = dateAt(line.words, 0) ? 0 : /^\d{1,4}\.?$/.test(line.words[0].text) && dateAt(line.words, 1) ? 1 : -1
    const { monies, rest } = moniesOf(at < 0 ? line.words : line.words.slice(at + dateAt(line.words, at)!.size))
    const words = rest.filter((w) => !/^(?:\||\d{1,2}:\d\d(?::\d\d)?|[ap]m|hrs)$/i.test(w.text))
    // The same line often repeats the date, as the day the bank counted it.
    for (let i = 0; i < words.length;) { const again = dateAt(words, i); if (again) words.splice(i, again.size); else i++ }
    const text = words.map((w) => w.text).join(' ').trim()
    if (/opening balance|brought forward|\bb\/f\b/i.test(text) && monies.length && opening === null && !found.length) opening = monies.at(-1)!.value
    if (at >= 0) {
      if (!monies.length || !/[a-z]/i.test(text) || NOT_ENTRY.test(text)) continue
      found.push({ date: dateAt(line.words, at)!.date, description: text, monies, page: line.page, y: line.y, from: words[0].x, to: monies[0].x, extra: 0 })
      continue
    }
    // A long description goes on under the first line, inside its own column.
    const last = found.at(-1)
    if (last && last.page === line.page && last.y - line.y <= 16 && last.extra < 4 && !monies.length && words.length && words[0].x >= last.from - 4 && words.at(-1)!.right <= last.to + 4 && !NOT_ENTRY.test(text)) {
      last.description += ` ${text}`
      last.y = line.y
      last.extra++
    }
  }

  const balances = found.map((f) => (f.monies.length > 1 ? f.monies.at(-1)!.value * (f.monies.at(-1)!.sign === -1 ? -1 : 1) : null))
  const amountOf = (f: Found, withBalance: boolean) => (withBalance ? f.monies.slice(0, -1) : f.monies).findLast((m) => m.value > 0)
  /** How far the balance moved with each entry, for a list that starts with the oldest or with the newest. */
  const moves = (newestFirst: boolean) => found.map((_, i) => {
    const now = balances[i], before = newestFirst ? balances[i + 1] ?? null : i ? balances[i - 1] : opening
    return now === null || before === null ? null : now - before
  })
  const agree = (all: (number | null)[]) => all.filter((n, i) => n !== null && n !== 0 && Math.abs(n) === amountOf(found[i], true)?.value).length
  const down = moves(false), up = moves(true), best = agree(up) > agree(down) ? up : down
  // Two amounts on a line can also be a foreign amount and its rupees, so a balance has to behave like one.
  const hasBalance = agree(best) > 0 && agree(best) >= best.filter((n) => n !== null).length / 2

  let wrong = 0
  const rows = found.flatMap((f, i): PdfRow[] => {
    const money = amountOf(f, hasBalance)
    if (!money) return []
    const moved = hasBalance ? best[i] : null, agrees = moved !== null && Math.abs(moved) === money.value
    if (moved !== null && !agrees) wrong++
    const middle = (money.x + money.right) / 2
    const sign = agrees ? Math.sign(moved) : money.sign || (columns && Math.abs(middle - columns.in) < Math.abs(middle - columns.out) ? 1 : -1)
    return [{ date: f.date, description: f.description.replace(/\s+/g, ' ').slice(0, 200), amount: sign * money.value }]
  })
  return { rows, wrong: hasBalance ? wrong : null }
}

/** Entries as a CSV file, which is what loading a statement takes. */
export const asCsv = (rows: PdfRow[]) => ['Date,Description,Amount', ...rows.map((r) => `${r.date},"${r.description.replaceAll('"', '""')}",${(r.amount / 100).toFixed(2)}`)].join('\n')
