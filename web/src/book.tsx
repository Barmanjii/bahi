import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { rupees } from './lib.ts'

/** The fountain pen. Its nib is the bottom left corner of the drawing, so placing that corner places the point. */
export const Pen = () => (
  <svg className="pen" viewBox="0 0 90 90" aria-hidden="true">
    <path className="pen-nib" d="M0 90 9 65 25 81z" />
    <path className="pen-slit" d="M1 89 14 76" />
    <path className="pen-gold" d="M9 65 14 60 30 76 25 81z" />
    <path className="pen-body" d="M14 60 66 8q8-6 14 2t2 14L30 76z" />
    <path className="pen-shine" d="M20 60 69 11" />
    <path className="pen-gold" d="M47 27 52 22 68 38 63 43z" />
  </svg>
)

/** Text fields where a person writes. Dates and choices are picked, not written. */
const WRITTEN = 'input:not([type=date], [type=checkbox], [type=range], [type=file], [type=search])'
const ruler = document.createElement('canvas').getContext('2d')!
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** A pen that follows the writing in any field inside a box, and lifts away once the typing pauses. */
export function WritingPen({ inside }: { inside: RefObject<HTMLElement | null> }) {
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
  return <div className="writing-pen" ref={holder} aria-hidden="true"><Pen /></div>
}

/** What the pen writes on the slip: who it was, and how much. */
export interface Writing { name: string; amount?: number }
export interface Note { id: number; text: string; writing?: Writing }

/** The line at the foot of the page that says what just happened. New entries are written out by the pen. */
export function Slip({ note }: { note: Note }) {
  const { writing, text } = note
  if (!writing) return <p className="slip">{text}</p>
  return (
    <p className="slip written">
      <span className="slip-kind">{text}</span>
      <span className="slip-line">
        <span className="slip-ink"><span>{writing.name}</span>{writing.amount !== undefined && <span>{rupees(writing.amount, true)}</span>}</span>
        <span className="slip-pen" aria-hidden="true"><Pen /></span>
      </span>
    </p>
  )
}

/** The red cloth cover, which swings open once when the app is first opened in a browser tab. */
export function Cover() {
  const [shut, setShut] = useState(() => !sessionStorage.getItem('opened') && !calm())
  useEffect(() => {
    if (!shut) return
    sessionStorage.setItem('opened', 'yes')
    const open = () => setShut(false)
    addEventListener('pointerdown', open)
    addEventListener('keydown', open)
    return () => { removeEventListener('pointerdown', open); removeEventListener('keydown', open) }
  }, [shut])
  if (!shut) return null
  return (
    <div className="cover" aria-hidden="true">
      <div className="cover-board" onAnimationEnd={() => setShut(false)}>
        <div className="cover-title"><strong>Bahi</strong><span lang="hi">बही</span></div>
      </div>
    </div>
  )
}
