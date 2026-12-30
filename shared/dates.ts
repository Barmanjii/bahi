/** Dates are plain YYYY-MM-DD strings everywhere, months are YYYY-MM. */

const pad = (n: number) => String(n).padStart(2, '0')

/** Today on this computer's clock. */
export function today(): string {
  const d = new Date()
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Days in a month given as YYYY-MM. */
export function daysIn(month: string): number {
  const [y, m] = month.split('-').map(Number)
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

/** Shift a YYYY-MM month by a number of months. */
export function addMonths(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1 + by, 1))
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`
}

/** Shift a date by months, keeping the day where the month is long enough. */
export function addMonthsToDate(date: string, by: number): string {
  const month = addMonths(date.slice(0, 7), by)
  return `${month}-${pad(Math.min(Number(date.slice(8)), daysIn(month)))}`
}

/** Shift a date by a number of days. */
export function addDays(date: string, by: number): string {
  return new Date(Date.parse(date) + by * 864e5).toISOString().slice(0, 10)
}

/** Whole days from one date to another. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / 864e5)
}

/** True for a real calendar date written as YYYY-MM-DD. */
export function isDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(value)) return false
  const t = Date.parse(value)
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === value
}
