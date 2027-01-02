import { useState } from 'react'
import { iconFor } from '../../shared/icons.ts'
import type { Cut, PatternView } from '../../shared/types.ts'
import { attempt } from './dialogs.tsx'
import { Sticker } from './feed.tsx'
import { api, go, monthName, monthShort, rupees, short, useData } from './lib.ts'
import { Empty, Money, PageHead, Problem, useLedger } from './ui.tsx'

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], FULL = ['Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays', 'Sundays']

/** Says in words what was found and what to do about it. */
function words(c: Cut): { title: string; about: string } {
  if (c.kind === 'subscription') return { title: `Stop ${c.name}`, about: `${rupees(c.now)} every ${c.every}.${c.before ? ` It was ${rupees(c.before)} before.` : ''} Still using it?` }
  if (c.kind === 'rise') return { title: `${c.name}, back to what it was`, about: `${rupees(c.now)} a month lately, up from ${rupees(c.before!)} three months before that.` }
  if (c.kind === 'often') return { title: `${c.name}, once less a week`, about: `${c.times} times a month, about ${rupees(c.now)} each.` }
  return { title: `No more ${c.name.toLowerCase()}`, about: `About ${rupees(c.now)} a month in charges that can mostly be avoided.` }
}

/** What changed in the last months, and where spending could be less. */
export function PatternsPage() {
  const { setup, version, changed, say } = useLedger()
  const { data, error } = useData<PatternView>('patterns', version)
  // A tick shows at once, before the server has saved it.
  const [ticked, setTicked] = useState<Record<string, boolean>>({})
  if (error) return <Problem text={error} />
  if (!data) return null
  if (data.months.length < 2) return <><PageHead title="Spend less" /><Empty title="Not enough to go on yet"><p>Two whole months of entries are enough to start seeing patterns. Older statements count too.</p></Empty></>
  const total = (cuts: Cut[]) => cuts.reduce((s, c) => s + c.saves, 0)
  const isPicked = (c: Cut) => ticked[c.key] ?? c.picked
  const picked = data.cuts.filter(isPicked)
  const pick = async (c: Cut, on: boolean) => {
    setTicked((t) => ({ ...t, [c.key]: on }))
    if (await attempt(() => api('patterns/pick', 'POST', { key: c.key, picked: on }), say)) changed()
    else setTicked((t) => ({ ...t, [c.key]: !on }))
  }
  const sticker = (name: string, categoryId: number | null) => { const c = setup.categories.find((x) => x.id === categoryId); return <Sticker icon={iconFor(name, c, -1)} /> }
  const top = Math.max(...data.week, 1), dear = data.week.indexOf(Math.max(...data.week))
  const span = `${monthName(data.months[0])} to ${monthName(data.months.at(-1)!)}`
  return (
    <>
      <PageHead title="Spend less" label={picked.length ? 'You would keep, every year' : 'Within reach, every year'} figure={total(picked.length ? picked : data.cuts)}
        facts={picked.length ? [['Picked', `${picked.length} of ${data.cuts.length}`], ['A month', rupees(Math.round(total(picked) / 12))]] : []} />
      <div className="columns">
        <section className="block paper">
          <h2>What you could cut</h2>
          {data.cuts.length === 0 ? <p className="hint">Nothing stands out in {span}. Subscriptions and habits that cost more than before show up here.</p> : <>
            <p className="hint">Tick what you are willing to change and see what it adds up to. Nothing is cancelled from here.</p>
            <ul className="cuts">{data.cuts.map((c) => {
              const { title, about } = words(c)
              return (
                <li key={c.key}>
                  <input type="checkbox" id={c.key} checked={isPicked(c)} onChange={(e) => pick(c, e.target.checked)} />
                  {sticker(c.name, c.categoryId)}
                  <label htmlFor={c.key}><b>{title}</b><small>{about}</small></label>
                  <span className="keep"><Money paise={c.saves} /><small>a year</small></span>
                </li>
              )
            })}</ul>
          </>}
        </section>
        <div>
          <section className="block paper">
            <h2>Where it goes</h2>
            <ul className="places">{data.places.map((p) => (
              <li key={p.merchant}>{sticker(p.merchant, p.categoryId)}<span className="who"><button className="bare" onClick={() => go('transactions', { q: p.merchant })}>{p.merchant}</button><small>{p.times} {p.times === 1 ? 'time' : 'times'}</small></span><Money paise={p.total} /></li>
            ))}</ul>
          </section>
          <section className="block paper week">
            <h2>{FULL[dear]} cost the most</h2>
            <p className="hint">What an average day costs, without repeating charges and rare big ones.</p>
            <div className="bill-bars" role="img" aria-label={DAYS.map((d, i) => `${d} ${rupees(data.week[i])}`).join(', ')}>{data.week.map((n, i) => (
              <div key={i} className={i === dear ? 'dear' : undefined} aria-hidden="true"><span><small>{short(n)}</small><i style={{ height: `${(n / top) * 110}px` }} /></span>{DAYS[i]}</div>
            ))}</div>
          </section>
        </div>
      </div>
      <section className="block paper">
        <h2>Month by month</h2>
        <p className="hint">{span}. The last three months are compared with the three before.</p>
        <ul className="trends">{data.trends.slice(0, 9).map((t) => {
          const high = Math.max(...t.months, 1), by = t.before ? Math.round((t.now / t.before - 1) * 100) : null
          return (
            <li key={t.name}><button onClick={() => go('transactions', { category: t.categoryId ?? 'none' })}>
              <span className="name"><b>{t.name}</b><Money paise={t.now} /></span>
              <span className="six" role="img" aria-label={data.months.map((m, i) => `${monthShort(m)} ${rupees(t.months[i])}`).join(', ')}>{t.months.map((n, i) => <i key={i} style={{ height: `${Math.max(0, n / high) * 100}%` }} />)}</span>
              <small>a month lately{by === null ? '' : Math.abs(by) < 5 ? ', about the same' : <>, <b className={by > 0 ? 'moved-up' : 'moved-down'}>{by > 0 ? 'up' : 'down'} {Math.abs(by)}%</b></>}</small>
            </button></li>
          )
        })}</ul>
      </section>
    </>
  )
}
