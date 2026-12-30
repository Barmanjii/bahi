import { addDays, addMonthsToDate } from './dates.ts'

/** The card year a date falls in. It runs from one yearly fee to the next, or January to December when the fee date is not known. */
export function cardYear(feeOn: string | null, on: string): { from: string; to: string } {
  const start = feeOn ?? `${on.slice(0, 4)}-01-01`
  let years = Number(on.slice(0, 4)) - Number(start.slice(0, 4))
  if (addMonthsToDate(start, years * 12) > on) years--
  return { from: addMonthsToDate(start, years * 12), to: addDays(addMonthsToDate(start, (years + 1) * 12), -1) }
}
