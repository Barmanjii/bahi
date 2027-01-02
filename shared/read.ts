import { isDate } from './dates.ts'

const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ')

/** Reads the date styles Indian banks use. Day always comes before month. */
export function readDate(value: string): string | null {
  const v = value.trim()
  let m = v.match(/^(\d{4})-(\d\d)-(\d\d)/)
  let out = m && `${m[1]}-${m[2]}-${m[3]}`
  if (!out && (m = v.match(/^(\d{1,2})[/\-. ](\d{1,2}|[a-z]{3,9})[/\-., ]+(\d{4}|\d\d)\b/i))) {
    const month = /^\d/.test(m[2]) ? Number(m[2]) : MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1
    out = `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${String(month).padStart(2, '0')}-${m[1].padStart(2, '0')}`
  }
  return isDate(out) ? out : null
}

/** Reads an amount into paise. Understands 1,23,456.78, (500), 500 Dr and a rupee sign. */
export function readAmount(value: string): number | null {
  const v = value.trim()
  // No amount is this long, and checking a very long one takes seconds.
  if (!v || v === '-' || v.length > 60) return null
  const digits = v.replace(/₹|rs\.?|inr|,|\s|\(|\)|[cd]r\.?$/gi, '')
  if (!/^[+-]?\d*\.?\d+$/.test(digits)) return null
  const n = Math.round(Number(digits) * 100)
  return /^\(.*\)$/.test(v) || /dr\.?$/i.test(v) ? -Math.abs(n) : n
}
