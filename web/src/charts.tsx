import { useEffect, useRef, useState } from 'react'
import { addMonths, daysIn } from '../../shared/dates.ts'
import type { Line, MonthView, YearView } from '../../shared/types.ts'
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

const GRAPHS = [['bars', 'Bars'], ['lines', 'Lines'], ['left', 'Left over']] as const

/** Money in and out for twelve months, as pairs of bars, as two lines, or as what was left each month. */
export function YearChart({ view }: { view: YearView }) {
  const [on, setOn] = useState<number | null>(null)
  const out = (m: YearView['months'][number]) => m.spend + m.loan + m.invest
  const [box, W] = useWidth(920)
  const H = W < 600 ? 200 : 260, L = 48, B = 28, T = 12
  const [graph, setGraph] = useState<string>(() => GRAPHS.find(([k]) => k === localStorage.getItem('year-graph'))?.[0] ?? 'bars')
  const left = (m: YearView['months'][number]) => m.in - out(m)
  const all = graph === 'left' ? view.months.map(left) : view.months.flatMap((m) => [m.in, out(m)])
  const max = ceiling(Math.max(...all, 100)), least = Math.min(...all), min = least < 0 ? -ceiling(-least) : 0
  const Y = (v: number) => T + (H - T - B) * (1 - (v - min) / (max - min))
  const slot = (W - L) / 12
  const wide = Math.min(18, Math.floor(slot * 0.32))
  const bar = (x: number, v: number, cls: string) => {
    const y = Y(v), h = Y(0) - y, r = Math.min(4, h, wide / 2)
    return v > 0 && h > 0 && <path className={cls} d={`M${x} ${Y(0)}V${y + r}q0 ${-r} ${r} ${-r}h${wide - 2 * r}q${r} 0 ${r} ${r}V${Y(0)}z`} />
  }
  const middle = (i: number) => L + slot * i + slot / 2
  const line = (of: (m: YearView['months'][number]) => number) => view.months.map((m, i) => (m.hasData ? `${view.months[i - 1]?.hasData ? 'L' : 'M'}${middle(i)} ${Y(of(m))}` : '')).join('')
  const m = on === null ? null : view.months[on]
  return (
    <figure className="chart">
      <figcaption>
        {graph === 'left' ? <span>What was left each month, after loans and investments</span> : <><span className="key"><i className="in" /> Money in</span>
          <span className="key"><i className="out" /> Money out, with loans and investments</span></>}
        <span className="switch" role="group" aria-label="Kind of graph">{GRAPHS.map(([k, label]) => <button key={k} aria-pressed={k === graph} onClick={() => { localStorage.setItem('year-graph', k); setGraph(k) }}>{label}</button>)}</span>
      </figcaption>
      <div className="chart-box" ref={box}>
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${graph === 'left' ? 'What was left' : 'Money in and out'} for each month of ${view.label}. The table below has the same numbers.`}>
          {[...(min ? [min] : []), 0, max / 2, max].map((v) => <g key={v}><line x1={L} x2={W} y1={Y(v)} y2={Y(v)} className="grid" />{(v >= 0 || Y(v) - Y(0) > 16) && <text x={L - 8} y={Y(v) + 4} textAnchor="end">{v < 0 && '−'}{short(Math.abs(v))}</text>}</g>)}
          {view.months.map((row, i) => (
            <g key={row.month} onMouseEnter={() => setOn(i)} onMouseLeave={() => setOn(null)} onClick={() => row.hasData && go('month', { m: row.month })} className={row.hasData ? 'slot' : ''}>
              <rect x={L + slot * i} y={T} width={slot} height={H - T} className={on === i ? 'band on' : 'band'} />
              {graph === 'bars' && <>{bar(middle(i) - wide - 1, row.in, 'in')}{bar(middle(i) + 1, out(row), 'out')}</>}
              {graph === 'left' && row.hasData && <rect className={left(row) < 0 ? 'less' : 'more'} x={middle(i) - wide} width={wide * 2} y={Math.min(Y(0), Y(left(row)))} height={Math.abs(Y(0) - Y(left(row)))} rx={Math.min(3, Math.abs(Y(0) - Y(left(row))) / 2)} />}
              <text x={middle(i)} y={H - 8} textAnchor="middle">{monthShort(row.month)}</text>
            </g>
          ))}
          {graph === 'lines' && <g className="lines"><path className="in" d={line((m) => m.in)} /><path className="out" d={line(out)} />
            {view.months.map((m, i) => m.hasData && <g key={m.month}><circle className="in" cx={middle(i)} cy={Y(m.in)} r="4" /><circle className="out" cx={middle(i)} cy={Y(out(m))} r="4" /></g>)}</g>}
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

/** Where a month's money went, the biggest first, as bars or as a ring. */
export function WentChart({ lines, month }: { lines: Line[]; month: string }) {
  const [ring, setRing] = useState(() => localStorage.getItem('went-graph') === 'ring')
  const [on, setOn] = useState<number | null>(null)
  const sorted = lines.filter((l) => l.total > 0).toSorted((a, b) => b.total - a.total)
  if (sorted.length < 2) return null
  const rest = sorted.length > 7 ? sorted.slice(6) : []
  const shown = [...sorted.slice(0, sorted.length - rest.length).map((l) => ({ name: l.name, total: l.total, id: l.categoryId })), ...(rest.length ? [{ name: `${rest.length} more`, total: rest.reduce((s, l) => s + l.total, 0), id: undefined }] : [])]
  const all = shown.reduce((s, l) => s + l.total, 0), top = Math.max(...shown.map((l) => l.total))
  const part = (v: number) => (v / all < 0.01 ? 'under 1%' : `${Math.round((v / all) * 100)}%`)
  const R = 62, round = 2 * Math.PI * R
  const choose = (v: boolean) => { localStorage.setItem('went-graph', v ? 'ring' : 'bars'); setRing(v) }
  return (
    <section className="chart went">
      <header><h2>Where it went</h2><div className="switch" role="group" aria-label="Kind of graph"><button aria-pressed={!ring} onClick={() => choose(false)}>Bars</button><button aria-pressed={ring} onClick={() => choose(true)}>Ring</button></div></header>
      <div className={ring ? 'ring' : undefined}>
        {ring && <svg viewBox="0 0 160 160" aria-hidden="true">{shown.map((l, i) => {
          const from = shown.slice(0, i).reduce((s, x) => s + x.total, 0) / all, size = (l.total / all) * round
          return <circle key={l.name} data-shade={i} className={on === i ? 'on' : undefined} cx="80" cy="80" r={R} strokeDasharray={`${Math.max(1, size - 2)} ${round}`} transform={`rotate(${from * 360 - 90} 80 80)`} onMouseEnter={() => setOn(i)} onMouseLeave={() => setOn(null)} />
        })}<text x="80" y="76" textAnchor="middle">{on === null ? 'In all' : part(shown[on].total)}</text><text x="80" y="96" textAnchor="middle" className="big">{short(on === null ? all : shown[on].total)}</text></svg>}
        <ul>{shown.map((l, i) => (
          <li key={l.name} className={on === i ? 'on' : undefined} onMouseEnter={() => setOn(i)} onMouseLeave={() => setOn(null)}>
            {ring && <i className="dot" data-shade={i} />}
            {l.id === undefined ? <span>{l.name}</span> : <button className="link" onClick={() => go('transactions', { month, category: String(l.id ?? 'none') })}>{l.name}</button>}
            <small>{part(l.total)}</small><b>{rupees(l.total)}</b>
            {!ring && <span className="bar"><i style={{ width: `${(l.total / top) * 100}%` }} /></span>}
          </li>
        ))}</ul>
      </div>
    </section>
  )
}
