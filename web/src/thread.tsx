import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { addDays } from '../../shared/dates.ts'
import type { MonthView } from '../../shared/types.ts'
import { Pen } from './book.tsx'
import { useWidth } from './charts.tsx'
import { day, monthName, rupees } from './lib.ts'
import { useLedger } from './ui.tsx'

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches

interface Point { date: string; balance: number; in: number; out: number; names: string[]; ahead: boolean }

/** Every day of the month, then for the current month what each due will leave in the bank. */
function useDays(view: MonthView): Point[] {
  const { setup } = useLedger()
  return useMemo(() => {
    const past = view.bank.map((d, i): Point => ({ ...d, date: `${view.month}-${String(i + 1).padStart(2, '0')}`, names: d.top ? [d.top] : [], ahead: false }))
    if (past.length) past.unshift({ ...past[0], date: addDays(past[0].date, -1), balance: past[0].balance - past[0].in + past[0].out, in: 0, out: 0, names: [] })
    if (!past.length || view.month !== setup.today.slice(0, 7)) return past
    const all = [...past]
    let balance = past.at(-1)!.balance
    for (let n = 1; n <= 31; n++) {
      const date = addDays(setup.today, n)
      // A bill that is already late is taken as paid tomorrow. Charges on a card wait for that card's bill.
      const dues = view.dues.filter((d) => !d.onCard && (d.date === date || (n === 1 && d.date <= setup.today)))
      const out = dues.reduce((s, d) => s + d.amount, 0)
      balance -= out
      all.push({ date, balance, in: 0, out, names: dues.map((d) => d.name), ahead: true })
    }
    return all
  }, [view, setup.today])
}

/** The month as one gold thread: the money in the bank each day, stitched up to today and pinned out ahead for what is due. */
export function Weave({ view, children }: { view: MonthView; children: ReactNode }) {
  const { setup, book } = useLedger()
  const days = useDays(view)
  const [box, W] = useWidth(1000)
  const [on, setOn] = useState<number | null>(null)
  const [sewn, setSewn] = useState(() => (calm() ? 1 : 0))
  const frame = useRef(0)
  const now = days.findLastIndex((d) => !d.ahead)
  useEffect(() => {
    if (calm()) return
    const start = performance.now() + 250
    const sew = (t: number) => {
      const p = Math.min(1, Math.max(0, (t - start) / 1500))
      setSewn(1 - (1 - p) ** 3)
      if (p < 1) frame.current = requestAnimationFrame(sew)
    }
    frame.current = requestAnimationFrame(sew)
    return () => cancelAnimationFrame(frame.current)
  }, [])

  const t = view.totals, running = view.month === setup.today.slice(0, 7)
  const H = W < 600 ? 200 : 246, T = 34, B = 74, edge = 14
  const low = Math.min(...days.map((d) => d.balance)), high = Math.max(...days.map((d) => d.balance))
  const X = (i: number) => edge + ((W - 2 * edge) * i) / Math.max(1, days.length - 1)
  const Y = (v: number) => T + (H - T - B) * (high === low ? 0.5 : 1 - (v - low) / (high - low))
  const path = (from: number, to: number) => days.slice(from, to + 1).map((d, n) => {
    const x = X(from + n), y = Y(d.balance)
    if (!n) return `M${x} ${y}`
    const mid = (X(from + n - 1) + x) / 2
    return `C${mid} ${Y(days[from + n - 1].balance)} ${mid} ${y} ${x} ${y}`
  }).join('')
  const most = Math.max(...days.map((d) => d.out), 1)
  const at = on ?? now, seen = days[at], end = days.at(-1)
  const reach = sewn * now, step = Math.floor(reach), part = reach - step
  const needle = days.length ? { x: X(reach), y: Y(days[step].balance + ((days[step + 1]?.balance ?? days[step].balance) - days[step].balance) * part * part * (3 - 2 * part)) } : null
  const done = sewn === 1

  return (
    <section className="weave" aria-label={`${monthName(view.month)} at a glance`}>
      <header>
        {children}
        <p className="left"><span>{t.left < 0 ? 'Short by' : running ? 'Left so far this month' : 'Left over'}</span><strong className="foil">{rupees(Math.abs(t.left))}</strong></p>
        <dl>
          <div><dt>Came in</dt><dd>{rupees(t.in)}</dd></div>
          <div><dt>Went out</dt><dd>{rupees(t.spend + t.loan + t.invest)}</dd></div>
        </dl>
      </header>
      <div className="thread" ref={box}>
        {!seen ? <p className="thread-none">Set an opening balance on a bank account to see your money run through the month here.</p> : <>
          <p className="readout"><b>{day(seen.date, setup.today)}</b> {rupees(seen.balance)} in the bank{seen.in > 0 && <span>, {rupees(seen.in)} in</span>}{seen.out > 0 && <span>, {rupees(seen.out)} {seen.ahead ? 'to pay' : 'out'}</span>}{seen.names.length > 0 && <i>{seen.names.join(', ')}</i>}</p>
          <svg viewBox={`0 0 ${W} ${H}`} height={H} aria-hidden="true">
            <defs><clipPath id="sewn"><rect x="0" y="-20" width={needle!.x} height={H + 40} /></clipPath></defs>
            {days.map((d, i) => d.out > 0 && <line key={d.date} className={d.ahead ? 'stitch ahead' : 'stitch'} x1={X(i)} x2={X(i)} y1={H - 22} y2={H - 22 - Math.max(2, (d.out / most) * 30)} />)}
            {end!.ahead && <path className="ahead" d={path(now, days.length - 1)} />}
            <g clipPath="url(#sewn)"><path className="shade" d={path(0, now)} /><path className="gold" d={path(0, now)} /></g>
            {days.map((d, i) => d.ahead && d.out > 0 && <circle key={d.date} className="knot" cx={X(i)} cy={Y(d.balance)} r="4.5" />)}
            {on !== null && <g className="mark"><line x1={X(at)} x2={X(at)} y1={T - 16} y2={H - 22} /><circle cx={X(at)} cy={Y(seen.balance)} r="6" /></g>}
            <text x={X(0)} y={H - 4}>{day(days[0].date, setup.today)}</text>
            {end!.ahead ? <text x={X(now)} y={H - 4} textAnchor="middle" className="today">Today</text> : null}
            <text x={X(days.length - 1)} y={H - 4} textAnchor="end">{day(end!.date, setup.today)}</text>
            {end!.ahead && done && <text className="after" x={X(days.length - 1)} y={Y(end!.balance) + 24} textAnchor="end">{rupees(end!.balance)} after what is due</text>}
          </svg>
          {on === null && <span className={needle!.x > W - 90 ? 'needle flip' : 'needle'} style={{ transform: `translate(${needle!.x}px, ${needle!.y}px)` }}><Pen kind={book.look.pen === 'none' ? 'fountain' : book.look.pen} /></span>}
          <input type="range" min="0" max={days.length - 1} value={at} aria-label="Day" aria-valuetext={`${day(seen.date, setup.today)}, ${rupees(seen.balance)} in the bank`}
            onChange={(e) => setOn(Number(e.target.value))} onBlur={() => setOn(null)} onPointerLeave={() => setOn(null)}
            onPointerMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); setOn(Math.max(0, Math.min(days.length - 1, Math.round(((e.clientX - r.left - edge) / (r.width - 2 * edge)) * (days.length - 1))))) }} />
        </>}
      </div>
    </section>
  )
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

