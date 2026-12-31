import type { DatabaseSync } from 'node:sqlite'
import { addMonths, today } from '../shared/dates.ts'
import type { Cut, PatternView } from '../shared/types.ts'
import { readSetting, writeSetting } from './db.ts'
import { apps, COUNTS_AS } from './views.ts'

/** Buying less of these saves nothing by going less often. */
const STAPLES = /grocer|milk|vegetable|rent|health|school|fees|utilit|electric|gas|phone|insur|house help|family/i
const FEES = /\b(?:bank|late|payment)\b.*\bfees?\b|penalt|bank charges/i
const YEARLY = { week: 52, month: 12, year: 1 }
const mean = (all: number[]) => (all.length ? all.reduce((s, n) => s + n, 0) / all.length : 0)
const median = (all: number[]) => all.toSorted((a, b) => a - b)[all.length >> 1]
const picks = (db: DatabaseSync) => new Set(JSON.parse(readSetting(db, 'cuts') ?? '[]') as string[])

/** Remembers which savings a person has picked. */
export function pickCut(db: DatabaseSync, key: string, picked: boolean) {
  const all = picks(db)
  if (picked) all.add(key)
  else all.delete(key)
  writeSetting(db, 'cuts', JSON.stringify([...all].slice(-200)))
}

/** How spending has gone over the last six whole months, and where it could be less. The month that is still running is left out. */
export function patterns(db: DatabaseSync): PatternView {
  const now = today().slice(0, 7), first = String(db.prepare('SELECT min(date) AS d FROM transactions').get()!.d ?? now).slice(0, 7)
  const months = [6, 5, 4, 3, 2, 1].map((n) => addMonths(now, -n)).filter((m) => m >= first)
  const rows = !months.length ? [] : db.prepare(`SELECT t.date, t.merchant, t.category_id AS id, coalesce(c.name, 'Not sorted yet') AS name, -t.amount AS amount FROM transactions t
    LEFT JOIN categories c ON c.id = t.category_id WHERE t.date >= ? AND t.date < ? AND ${COUNTS_AS} = 'spend' ORDER BY t.date`).all(`${months[0]}-01`, `${now}-01`)
    .map((r) => ({ date: String(r.date), merchant: String(r.merchant), categoryId: r.id === null ? null : Number(r.id), name: String(r.name), amount: Number(r.amount) }))
  const charges = apps(db).filter((a) => a.active), regular = new Set(charges.map((a) => a.merchant)), picked = picks(db)
  const cuts: Omit<Cut, 'picked'>[] = charges.filter((a) => a.group === 'subscription').map((a) => ({
    key: `subscription:${a.accountId}:${a.merchant}`, kind: 'subscription', name: a.merchant, categoryId: a.categoryId, accountId: a.accountId,
    saves: a.usual * YEARLY[a.every], now: a.usual, before: a.change > a.usual * 0.05 ? a.usual - a.change : null, times: null, every: a.every,
  }))

  const trends = [...Map.groupBy(rows, (r) => r.name)].map(([name, list]) => {
    const each = months.map((m) => list.filter((r) => r.date.startsWith(m)).reduce((s, r) => s + r.amount, 0))
    const late = mean(each.slice(-3)), early = months.length === 6 ? mean(each.slice(0, 3)) : null
    // A thing bought only now and then, like a trip, is not a habit that went up.
    const habit = each.filter((n) => n > 0).length === months.length
    const own = list.filter((r) => r.amount > 0 && !regular.has(r.merchant)), times = own.length / months.length, one = own.length ? median(own.map((r) => r.amount)) : 0
    const categoryId = list[0].categoryId, base = { name, categoryId, accountId: null, every: null }
    const found: Omit<Cut, 'picked'>[] = []
    if (categoryId !== null && early !== null && habit && late > early * 1.15 && late - early >= 30000) found.push({ ...base, key: `rise:${name}`, kind: 'rise', saves: Math.round((late - early) * 12), now: Math.round(late), before: Math.round(early), times: null })
    if (categoryId !== null && times >= 6 && !STAPLES.test(name)) found.push({ ...base, key: `often:${name}`, kind: 'often', saves: one * 52, now: one, before: null, times: Math.round(times) })
    if (FEES.test(name)) { const all = Math.round(mean(each) * 12); if (all > 0) found.push({ ...base, key: `fees:${name}`, kind: 'fees', saves: all, now: Math.round(mean(each)), before: null, times: null }) }
    // One idea for each category, so the same money is not counted as saved twice.
    if (found.length) cuts.push(found.toSorted((a, b) => b.saves - a.saves)[0])
    return { name, categoryId, months: each, now: Math.round(late), before: early === null ? null : Math.round(early) }
  }).filter((t) => t.now > 0).sort((a, b) => b.now - a.now)

  const week = Array(7).fill(0) as number[], days = Array(7).fill(0) as number[]
  const weekday = (date: string | number) => (new Date(date).getUTCDay() + 6) % 7
  if (months.length) for (let t = Date.parse(`${months[0]}-01`); t < Date.parse(`${now}-01`); t += 864e5) days[weekday(t)]++
  // One big ticket would otherwise decide which day of the week costs the most.
  const loose = rows.filter((r) => !regular.has(r.merchant)), big = loose.length ? median(loose.map((r) => r.amount)) * 10 : 0
  for (const r of loose) if (r.amount <= big) week[weekday(r.date)] += r.amount
  const places = [...Map.groupBy(loose, (r) => r.merchant)]
    .map(([merchant, list]) => ({ merchant, categoryId: list.at(-1)!.categoryId, times: list.filter((r) => r.amount > 0).length, total: list.reduce((s, r) => s + r.amount, 0) }))
    .filter((p) => p.total > 0).sort((a, b) => b.total - a.total).slice(0, 6)
  return { months, cuts: cuts.map((c) => ({ ...c, picked: picked.has(c.key) })).sort((a, b) => b.saves - a.saves), trends, week: week.map((n, i) => Math.round(n / Math.max(1, days[i]))), places }
}
