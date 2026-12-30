import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { addDays, addMonths, daysIn } from '../../shared/dates.ts'
import { loanStatus } from '../../shared/loan.ts'
import type { Loan, MonthView, YearView } from '../../shared/types.ts'
import { Pen } from './book.tsx'
import { useWidth } from './charts.tsx'
import { day, monthName, monthShort, rupees } from './lib.ts'
import { useLedger } from './ui.tsx'

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** One place on the thread. `say` is what the line above it reads out. */
export interface Point { label: string; value: number; stitch: number; ahead: boolean; say: string; names?: string[] }

/**
 * A gold thread sewn up to now, where the pen rests, then dots for what is still ahead.
 * Slide along it, or use the arrow keys, to read any point.
 */
export function Thread({ points, name, now: nowLabel, after }: { points: Point[]; name: string; now?: string; after?: string }) {
  const { book } = useLedger()
  const [box, W] = useWidth(1000)
  const [on, setOn] = useState<number | null>(null)
  const [sewn, setSewn] = useState(() => (calm() ? 1 : 0))
  const clip = useId()
  useEffect(() => {
    if (calm()) return
    let frame = 0
    const start = performance.now() + 250
    const sew = (t: number) => {
      const p = Math.min(1, Math.max(0, (t - start) / 1500))
      setSewn(1 - (1 - p) ** 3)
      if (p < 1) frame = requestAnimationFrame(sew)
    }
    frame = requestAnimationFrame(sew)
    return () => cancelAnimationFrame(frame)
  }, [])

  const now = Math.max(0, points.findLastIndex((p) => !p.ahead)), last = points.length - 1, ahead = now < last
  const H = W < 600 ? 200 : 246, T = 34, B = 74, edge = 14
  const low = Math.min(...points.map((p) => p.value)), high = Math.max(...points.map((p) => p.value))
  const X = (i: number) => edge + ((W - 2 * edge) * i) / Math.max(1, last)
  const Y = (v: number) => T + (H - T - B) * (high === low ? 0.5 : 1 - (v - low) / (high - low))
  const path = (from: number, to: number) => points.slice(from, to + 1).map((p, n) => {
    const x = X(from + n), y = Y(p.value)
    if (!n) return `M${x} ${y}`
    const mid = (X(from + n - 1) + x) / 2
    return `C${mid} ${Y(points[from + n - 1].value)} ${mid} ${y} ${x} ${y}`
  }).join('')
  const most = Math.max(...points.map((p) => p.stitch), 1)
  const at = Math.min(on ?? now, last), seen = points[at]
  const reach = sewn * now, step = Math.floor(reach), part = reach - step, next = points[step + 1] ?? points[step]
  const x = X(reach), y = Y(points[step].value + (next.value - points[step].value) * part * part * (3 - 2 * part))
  const gold = path(0, now)
  const pen = book.look.pen === 'none' ? 'fountain' : book.look.pen

  return (
    <div className="thread" ref={box}>
      <p className="readout"><b>{seen.label}</b> {seen.say}{!!seen.names?.length && <i>{seen.names.join(', ')}</i>}</p>
      <svg viewBox={`0 0 ${W} ${H}`} height={H} aria-hidden="true">
        <defs><clipPath id={clip}><rect x="0" y="-20" width={x} height={H + 40} /></clipPath></defs>
        {points.map((p, i) => p.stitch > 0 && <line key={p.label} className={p.ahead ? 'stitch ahead' : 'stitch'} x1={X(i)} x2={X(i)} y1={H - 22} y2={H - 22 - Math.max(2, (p.stitch / most) * 30)} />)}
        {ahead && <path className="ahead" d={path(now, last)} />}
        <g clipPath={`url(#${clip})`}><path className="shade" d={gold} /><path className="gold" d={gold} /></g>
        {points.map((p, i) => p.ahead && p.stitch > 0 && <circle key={p.label} className="knot" cx={X(i)} cy={Y(p.value)} r="4.5" />)}
        {on !== null && <g className="mark"><line x1={X(at)} x2={X(at)} y1={T - 16} y2={H - 22} /><circle cx={X(at)} cy={Y(seen.value)} r="6" /></g>}
        <text x={X(0)} y={H - 4}>{points[0].label}</text>
        {ahead && nowLabel && X(now) > 110 && X(last) - X(now) > 130 && <text x={X(now)} y={H - 4} textAnchor="middle" className="today">{nowLabel}</text>}
        <text x={X(last)} y={H - 4} textAnchor="end">{points[last].label}</text>
        {after && sewn === 1 && <text className="after" x={X(last)} y={Math.min(H - 52, Y(points[last].value) + 24)} textAnchor="end">{after}</text>}
      </svg>
      {on === null && <span className={x > W - 90 ? 'needle flip' : 'needle'} style={{ transform: `translate(${x}px, ${y}px)` }}><Pen kind={pen} /></span>}
      <input type="range" min="0" max={last} value={at} aria-label={name} aria-valuetext={`${seen.label}, ${seen.say}`}
        onChange={(e) => setOn(Number(e.target.value))} onBlur={() => setOn(null)} onPointerLeave={() => setOn(null)}
        onPointerMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); setOn(Math.max(0, Math.min(last, Math.round(((e.clientX - r.left - edge) / (r.width - 2 * edge)) * last)))) }} />
    </div>
  )
}

/** Money in the bank each day of a month and, for the current month, what each due will leave. */
export function MonthThread({ view }: { view: MonthView }) {
  const { setup } = useLedger()
  const points = useMemo(() => {
    const all: Point[] = []
    if (!view.bank.length) return all
    const add = (date: string, value: number, came: number, went: number, names: string[], ahead: boolean) => all.push({
      label: day(date, setup.today), value, stitch: went, ahead, names,
      say: `${rupees(value)} in the bank${came ? `, ${rupees(came)} in` : ''}${went ? `, ${rupees(went)} ${ahead ? 'to pay' : 'out'}` : ''}`,
    })
    const first = view.bank[0]
    add(addDays(`${view.month}-01`, -1), first.balance - first.in + first.out, 0, 0, [], false)
    view.bank.forEach((d, i) => add(addDays(`${view.month}-01`, i), d.balance, d.in, d.out, d.top ? [d.top] : [], false))
    if (view.month !== setup.today.slice(0, 7)) return all
    let left = view.bank.at(-1)!.balance
    for (let n = 1; n <= 31; n++) {
      const date = addDays(setup.today, n)
      // Anything late or due today is taken as paid tomorrow. Charges on a card wait for that card's bill.
      const dues = view.dues.filter((d) => !d.onCard && (d.date === date || (n === 1 && d.date <= setup.today)))
      const out = dues.reduce((s, d) => s + d.amount, 0)
      left -= out
      add(date, left, 0, out, dues.map((d) => d.name), true)
    }
    return all
  }, [view, setup.today])
  if (!points.length) return <p className="thread-none">Set an opening balance on a bank account to see your money run through the month here.</p>
  const end = points.at(-1)!
  return <Thread points={points} name="Day" now="Today" after={end.ahead ? `${rupees(end.value)} after what is due` : undefined} />
}

/** What has been kept, added up month by month. */
export function YearThread({ view }: { view: YearView }) {
  const points: Point[] = []
  let kept = 0
  for (const m of view.months) {
    if (!m.hasData) continue
    const left = m.in - m.spend - m.loan - m.invest
    kept += left
    points.push({ label: monthName(m.month), value: kept, stitch: 0, ahead: false, say: `${rupees(kept)} kept so far, ${rupees(Math.abs(left))} ${left < 0 ? 'more went out than came in' : 'left'} this month` })
  }
  return points.length > 1 ? <Thread points={points} name="Month" /> : null
}

/** Everything owed, month by month, from the first loan until the last one ends. */
export function LoansThread({ loans }: { loans: Loan[] }) {
  const { setup } = useLedger()
  const points = useMemo(() => {
    const rows = loans.flatMap((l) => (l.emi ? [{ ...l, emi: l.emi }] : [])).map((l) => ({ l, end: loanStatus(l, l.payments, setup.today) })).filter((r) => !r.end.neverEnds && r.end.endsOn)
    if (!rows.length || rows.length < loans.length) return []
    const now = setup.today.slice(0, 7)
    const from = rows.map((r) => addMonths(r.l.firstDue.slice(0, 7), -1)).sort()[0], to = rows.map((r) => r.end.endsOn!.slice(0, 7)).sort().at(-1)!
    const all: Point[] = []
    for (let m = from < now ? from : now; m <= to || m <= now; m = addMonths(m, 1)) {
      const date = m === now ? setup.today : `${m}-${daysIn(m)}`
      const value = rows.reduce((s, { l }) => s + (addMonths(l.firstDue.slice(0, 7), -1) > m ? 0 : Math.max(0, loanStatus(l, l.payments.filter((p) => p.date <= date), date).outstanding)), 0)
      all.push({ label: `${monthShort(m)} ${m.slice(0, 4)}`, value, stitch: 0, ahead: m > now, say: `${rupees(value)} ${m > now ? 'will be left' : 'owed'}` })
    }
    return all
  }, [loans, setup.today])
  return points.length > 2 ? <Thread points={points} name="Month" now="Now" after={points.at(-1)!.ahead ? `Clear by ${points.at(-1)!.label}` : undefined} /> : null
}

/** The leaf that turns over when the month changes. */
export function Leaf({ month }: { month: string }) {
  const last = useRef(month)
  const [turn, setTurn] = useState<{ id: string; way: string } | null>(null)
  useEffect(() => {
    if (month === last.current) return
    const way = month > last.current ? 'on' : 'back'
    last.current = month
    if (!calm()) setTurn({ id: month, way })
  }, [month])
  return turn && <div key={turn.id} className={`leaf ${turn.way}`} aria-hidden="true" onAnimationEnd={() => setTurn(null)} />
}

