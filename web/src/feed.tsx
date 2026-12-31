import { useMemo } from 'react'
import { addDays, daysBetween } from '../../shared/dates.ts'
import { emojiFor } from '../../shared/emoji.ts'
import type { Transaction } from '../../shared/types.ts'
import { EditEntry } from './dialogs.tsx'
import { day, rupees, weekday } from './lib.ts'
import { Money, useLedger } from './ui.tsx'

/** An emoji on a sticker. It repeats what the words beside it say, so it is hidden from screen readers. */
export const Sticker = ({ emoji }: { emoji: string }) => <span className="sticker" aria-hidden="true">{emoji}</span>

/** Entries under a heading for each day, with what that day cost. `whole` is false when the last day may have more entries to load, `quiet` allows notes on days with no spending. */
export function Feed({ rows, whole, quiet }: { rows: Transaction[]; whole: boolean; quiet: boolean }) {
  const { setup, open } = useLedger()
  const { accounts, categories } = useMemo(() => ({ accounts: new Map(setup.accounts.map((a) => [a.id, a.name])), categories: new Map(setup.categories.map((c) => [c.id, c])) }), [setup])
  const kindOf = (r: Transaction) => categories.get(r.categoryId ?? 0)?.kind ?? null
  const days = [...Map.groupBy(rows, (r) => r.date)].map(([date, list]) => ({
    date, list, spent: list.reduce((s, r) => ((kindOf(r) ?? (r.amount < 0 ? 'spend' : 'income')) === 'spend' ? s - r.amount : s), 0),
  }))
  const costs = days.map((d) => d.spent).filter((n) => n > 0).sort((a, b) => a - b)
  const usual = costs.length >= 7 ? costs[costs.length >> 1] : Infinity
  const title = (date: string) => (date === setup.today ? 'Today' : date === addDays(setup.today, -1) ? 'Yesterday' : `${weekday(date)}, ${day(date, setup.today)}`)
  let n = 0
  return (
    <div className="sheet entries">
      {days.map((d, i) => {
        const done = whole || i < days.length - 1, gap = quiet && i ? daysBetween(d.date, days[i - 1].date) - 1 : 0
        return (
          <section key={d.date}>
            {gap > 0 && gap <= 7 && <p className="rest-days"><span aria-hidden="true">🌱</span> {gap === 1 ? 'A day' : `${gap} days`} with nothing spent</p>}
            <h2><span>{title(d.date)}</span>{done && d.spent > 0 && <small>{d.spent > usual * 3 && <b><span aria-hidden="true">🔥</span> Big day</b>} {rupees(d.spent)} spent</small>}</h2>
            <ul>{d.list.map((r) => {
              const category = categories.get(r.categoryId ?? 0)
              return (
                <li key={r.id} onClick={() => open(<EditEntry entry={r} />)} style={{ '--n': Math.min(n++, 14) } as React.CSSProperties}>
                  <Sticker emoji={emojiFor(r.merchant, category?.name ?? null, category?.kind ?? null, r.amount)} />
                  <span className="who"><button className="bare">{r.merchant}</button>{(r.note ?? r.description) !== r.merchant && <small>{r.note ?? r.description}</small>}</span>
                  <span className={category ? 'cat' : 'cat unsorted'}>{category?.name ?? 'Not sorted yet'}</span>
                  <span className="acc">{accounts.get(r.accountId)}</span>
                  <span className={r.amount > 0 ? 'amt plus' : 'amt'}><Money paise={r.amount} exact sign /></span>
                </li>
              )
            })}</ul>
          </section>
        )
      })}
    </div>
  )
}
