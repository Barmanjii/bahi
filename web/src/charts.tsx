import { useEffect, useRef, useState } from 'react'
import { addMonths, daysIn } from '../../shared/dates.ts'
import type { MonthView, YearView } from '../../shared/types.ts'
import { go, monthName, monthShort, rupees, short } from './lib.ts'

/** The next round number for the top of an axis, whose half is round too. */
function ceiling(n: number) {
  const step = 10 ** Math.floor(Math.log10(n || 1))
  return [1, 2, 4, 6, 8, 10].find((k) => k * step >= n)! * step
}

/** The width a chart really has, so its text keeps the same size on every screen. */
export function useWidth(start: number) {
  const ref = useRef<HTMLDivElement>(null)
  const [width, set] = useState(start)
  useEffect(() => {
    const watch = new ResizeObserver(([e]) => set(Math.max(200, Math.round(e.contentRect.width))))
    watch.observe(ref.current!)
    return () => watch.disconnect()
  }, [])
  return [ref, width] as const
}

/** Spending so far, day by day, against the month before. */
export function PaceChart({ view }: { view: MonthView }) {
  const [box, W] = useWidth(240)
  const [on, setOn] = useState<number | null>(null)
  const { now, before } = view.pace
  if (now.length < 2) return null
  const H = 150, T = 10, B = 22, days = daysIn(view.month)
  const max = Math.max(...now, ...before, 100)
  const X = (i: number) => 4 + ((W - 8) * i) / (days - 1)
  const Y = (v: number) => T + (H - T - B) * (1 - Math.max(0, v) / max)
  const line = (vs: number[]) => vs.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(v).toFixed(1)}`).join('')
  const last = monthName(addMonths(view.month, -1))
  const at = Math.min(on ?? now.length - 1, now.length - 1)
  const was = before.length ? before[Math.min(at, before.length - 1)] : null
  return (
    <figure className="pace">
      <figcaption>Spent by {at + 1} {monthName(view.month)}<b>{rupees(now[at])}</b>{was !== null && <span><i /> {rupees(was)} by then in {last}</span>}</figcaption>
      <div ref={box}>
        <svg viewBox={`0 0 ${W} ${H}`} height={H} role="img" aria-label={`Spending added up day by day. ${rupees(now[at])} by day ${at + 1}${was === null ? '' : `, ${rupees(was)} by the same day in ${last}`}.`}
          onPointerMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); setOn(Math.max(0, Math.min(days - 1, Math.round(((e.clientX - r.left - 4) / (r.width - 8)) * (days - 1))))) }} onPointerLeave={() => setOn(null)}>
          <line x1="0" x2={W} y1={Y(0)} y2={Y(0)} className="grid" />
          {before.length > 1 && <path d={line(before)} className="before" />}
          <path d={line(now)} className="now" />
          <circle cx={X(at)} cy={Y(now[at])} r="5" />
          <text x="0" y={H - 4}>1</text><text x={W / 2} y={H - 4} textAnchor="middle">16</text><text x={W} y={H - 4} textAnchor="end">{days}</text>
        </svg>
      </div>
    </figure>
  )
}

/** Money in beside money out, one pair of bars a month. */
export function YearChart({ view }: { view: YearView }) {
  const [on, setOn] = useState<number | null>(null)
  const out = (m: YearView['months'][number]) => m.spend + m.loan + m.invest
  const [box, W] = useWidth(920)
  const H = W < 600 ? 200 : 260, L = 48, B = 28, T = 12
  const max = ceiling(Math.max(...view.months.flatMap((m) => [m.in, out(m)]), 100))
  const Y = (v: number) => T + (H - T - B) * (1 - Math.max(0, v) / max)
  const slot = (W - L) / 12
  const wide = Math.min(18, Math.floor(slot * 0.32))
  const bar = (x: number, v: number, cls: string) => {
    const y = Y(v), h = Y(0) - y, r = Math.min(4, h, wide / 2)
    return h > 0 && <path className={cls} d={`M${x} ${Y(0)}V${y + r}q0 ${-r} ${r} ${-r}h${wide - 2 * r}q${r} 0 ${r} ${r}V${Y(0)}z`} />
  }
  const m = on === null ? null : view.months[on]
  return (
    <figure className="chart">
      <figcaption>
        <span className="key"><i className="in" /> Money in</span>
        <span className="key"><i className="out" /> Money out, with loans and investments</span>
      </figcaption>
      <div className="chart-box" ref={box}>
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Money in and out for each month of ${view.label}. The table below has the same numbers.`}>
          {[0, 0.5, 1].map((f) => <g key={f}><line x1={L} x2={W} y1={Y(max * f)} y2={Y(max * f)} className="grid" /><text x={L - 8} y={Y(max * f) + 4} textAnchor="end">{short(max * f)}</text></g>)}
          {view.months.map((row, i) => (
            <g key={row.month} onMouseEnter={() => setOn(i)} onMouseLeave={() => setOn(null)} onClick={() => row.hasData && go('month', { m: row.month })} className={row.hasData ? 'slot' : ''}>
              <rect x={L + slot * i} y={T} width={slot} height={H - T} className={on === i ? 'band on' : 'band'} />
              {bar(L + slot * i + slot / 2 - wide - 1, row.in, 'in')}{bar(L + slot * i + slot / 2 + 1, out(row), 'out')}
              <text x={L + slot * i + slot / 2} y={H - 8} textAnchor="middle">{monthShort(row.month)}</text>
            </g>
          ))}
        </svg>
        {m?.hasData && (
          <div className="tip" style={{ left: `${((L + slot * (on! + 0.5)) / W) * 100}%` }} data-side={on! > 8 ? 'left' : on! < 3 ? 'right' : 'mid'}>
            <strong>{monthName(m.month)}</strong>
            <dl><dt>In</dt><dd>{rupees(m.in)}</dd><dt>Spent</dt><dd>{rupees(m.spend)}</dd><dt>Loans</dt><dd>{rupees(m.loan)}</dd><dt>Invested</dt><dd>{rupees(m.invest)}</dd><dt>Left</dt><dd>{rupees(m.in - out(m))}</dd></dl>
          </div>
        )}
      </div>
    </figure>
  )
}
