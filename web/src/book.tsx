import type { IconName } from '../../shared/icons.ts'
import { Icon } from './icons.tsx'
import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { drawn } from '../../shared/look.ts'
import type { Book, Look } from '../../shared/look.ts'
import { rupees } from './lib.ts'

type Kind = Look['pen']

/** Each pen's parts, with the point at the bottom left corner of the drawing. */
const PENS: Record<Exclude<Kind, 'none'>, [className: string, d: string][]> = {
  fountain: [['pen-nib', 'M0 90 9 65 25 81z'], ['pen-slit', 'M1 89 14 76'], ['pen-gold', 'M9 65 14 60 30 76 25 81z'], ['pen-body', 'M14 60 66 8q8-6 14 2t2 14L30 76z'], ['pen-shine', 'M20 60 69 11'], ['pen-gold', 'M47 27 52 22 68 38 63 43z']],
  ballpoint: [['pen-nib', 'M0 90 5 78 12 85z'], ['pen-body', 'M5 78 13 65 25 77 12 85z'], ['pen-clear', 'M13 65 62 16 74 28 25 77z'], ['pen-refill', 'M15 75 68 22'], ['pen-body', 'M62 16 72 6q5-3 9 2t2 9L74 28z']],
  pencil: [['pen-wood', 'M0 90 10 66 24 80z'], ['pen-lead', 'M0 90 3 82 8 87z'], ['pen-yellow', 'M10 66 62 14 76 28 24 80z'], ['pen-stripe', 'M17 73 69 21'], ['pen-nib', 'M62 14 67 9 81 23 76 28z'], ['pen-rubber', 'M67 9 71 5q6-4 11 1t3 13L81 23z']],
}

/** The pen drawing. Its point is the bottom left corner, so placing that corner places the point. */
export const Pen = ({ kind }: { kind: Kind }) => kind === 'none' ? null : (
  <svg className="pen" viewBox="0 0 90 90" aria-hidden="true">{PENS[kind].map(([className, d]) => <path key={d} className={className} d={d} />)}</svg>
)

/** Text fields where a person writes. Dates and choices are picked, not written. */
const WRITTEN = 'input:not([type=date], [type=checkbox], [type=radio], [type=range], [type=file], [type=search])'
const ruler = document.createElement('canvas').getContext('2d')!
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** A pen that follows the writing in any field inside a box, and lifts away once the typing pauses. */
export function WritingPen({ inside, kind }: { inside: RefObject<HTMLElement | null>; kind: Kind }) {
  const holder = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const box = inside.current!, pen = holder.current!
    let rest: ReturnType<typeof setTimeout>
    const lift = () => { delete pen.dataset.down }
    const write = (e: Event) => {
      const field = e.target as HTMLInputElement
      if (!field.matches(WRITTEN) || calm()) return lift()
      const style = getComputedStyle(field)
      ruler.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
      const at = field.getBoundingClientRect(), from = box.getBoundingClientRect()
      const written = ruler.measureText(field.value.slice(0, field.selectionEnd ?? undefined)).width - field.scrollLeft
      const x = Math.min(at.width - 6, parseFloat(style.paddingLeft) + Math.max(0, written))
      const landing = !('down' in pen.dataset)
      pen.style.transform = `translate(${at.left - from.left + x}px, ${at.top - from.top + at.height * 0.68}px)`
      if (landing) pen.getAnimations().forEach((a) => a.finish())
      pen.dataset.down = ''
      pen.firstElementChild!.animate([{ rotate: '0deg' }, { rotate: '-5deg', translate: '1px -3px' }, { rotate: '3deg', translate: '0 1px' }, { rotate: '0deg' }], { duration: 130, easing: 'ease-out' })
      clearTimeout(rest)
      rest = setTimeout(lift, 900)
    }
    box.addEventListener('input', write)
    box.addEventListener('focusout', lift)
    return () => { box.removeEventListener('input', write); box.removeEventListener('focusout', lift); clearTimeout(rest) }
  }, [inside])
  return <div className="writing-pen" ref={holder} aria-hidden="true"><Pen kind={kind} /></div>
}

/** What the pen writes on the slip: who it was, and how much. */
export interface Writing { name: string; amount?: number; icon?: IconName }
export interface Note { id: number; text: string; writing?: Writing; undo?: () => void }

/** The line at the foot of the page that says what just happened. New entries are written out by the pen. */
export function Slip({ note, kind }: { note: Note; kind: Kind }) {
  const { writing, text } = note
  if (!writing) return <p className="slip">{text}{note.undo && <button className="link" onClick={note.undo}>Undo</button>}</p>
  return (
    <p className="slip written">
      <span className="slip-kind">{text}</span>
      {writing.icon && <span className="slip-icon" aria-hidden="true"><Icon name={writing.icon} /></span>}
      <span className="slip-line">
        <span className="slip-ink"><span>{writing.name}</span>{writing.amount !== undefined && <span>{rupees(writing.amount, true)}</span>}</span>
        <span className="slip-pen" aria-hidden="true"><Pen kind={kind} /></span>
      </span>
    </p>
  )
}

/** The letter ब, for बही, hanging from a sewn top line. It marks the cover of every book. */
const Letter = () => (
  <svg className="cover-letter" viewBox="0 0 64 64" aria-hidden="true"><path className="sewn" d="M5 13h54" /><path d="M45 19v40M45 29c-9-6-30-5-30 10s21 16 30 7M22 30l17 19" /></svg>
)

/** The cloth cover, which swings open the first time a book is opened in a browser tab. */
export function Cover({ book }: { book: Book }) {
  const seen = `opened ${book.id}`
  const [shut, setShut] = useState(() => drawn(book.look).style !== 'digital' && !sessionStorage.getItem(seen) && !calm())
  useEffect(() => {
    if (!shut) return
    sessionStorage.setItem(seen, 'yes')
    const open = () => setShut(false)
    addEventListener('pointerdown', open)
    addEventListener('keydown', open)
    return () => { removeEventListener('pointerdown', open); removeEventListener('keydown', open) }
  }, [shut, seen])
  if (!shut) return null
  return (
    <div className="cover" aria-hidden="true">
      <div className="cover-board" onAnimationEnd={() => setShut(false)}>
        <div className="cover-title"><Letter /><strong>{book.name}</strong></div>
      </div>
    </div>
  )
}
