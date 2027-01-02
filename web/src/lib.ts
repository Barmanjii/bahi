import { useCallback, useEffect, useState } from 'react'

const whole = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 })
const exact = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** Paise as rupees with Indian commas. Paise show only when asked for and present. */
export function rupees(paise: number, showPaise = false): string {
  const n = Math.abs(paise) / 100
  const text = showPaise && paise % 100 !== 0 ? exact.format(n) : whole.format(n)
  return `${paise < 0 && text !== '0' ? '−' : ''}₹${text}`
}

/** Short form for chart axes: 50K, 1.2L, 3Cr. */
export function short(paise: number): string {
  const n = paise / 100
  const cut = (v: number, unit: string) => `${Number(v.toFixed(1))}${unit}`
  if (n >= 1e7) return cut(n / 1e7, 'Cr')
  if (n >= 1e5) return cut(n / 1e5, 'L')
  if (n >= 1e4) return cut(n / 1e3, 'K')
  return whole.format(n)
}

/** Reads what a person typed into paise, or null when it is not an amount. */
export function toPaise(value: string): number | null {
  const clean = value.replace(/[₹,\s]/g, '')
  return /^-?\d*\.?\d+$/.test(clean) ? Math.round(Number(clean) * 100) : null
}

const names = (month: 'long' | 'short') => new Intl.DateTimeFormat('en-IN', { month, timeZone: 'UTC' })
const long = names('long'), brief = names('short')
const utc = (d: string) => new Date(`${d.length === 7 ? `${d}-01` : d}T00:00:00Z`)

export const monthName = (m: string) => long.format(utc(m))
export const monthShort = (m: string) => brief.format(utc(m)).slice(0, 3)
const short7 = new Intl.DateTimeFormat('en-IN', { weekday: 'short', timeZone: 'UTC' })
/** Mon, Tue and so on. */
export const weekday = (d: string) => short7.format(utc(d))
/** 5 Dec, with the year only when it is not the current one. */
export function day(d: string, now: string): string {
  return `${Number(d.slice(8))} ${monthShort(d.slice(0, 7))}${d.slice(0, 4) === now.slice(0, 4) ? '' : ` ${d.slice(0, 4)}`}`
}

let openBook = localStorage.getItem('book') ?? ''
/** The book this tab has open. Another tab can have a different one open. */
export const currentBook = () => openBook
export const setCurrentBook = (id: string) => { openBook = id; localStorage.setItem('book', id) }

/** Asks for something in the open book. */
export const api = <T,>(path: string, method = 'GET', body?: unknown) => request<T>(`book/${openBook}/${path}`, method, body)

/** The server that runs inside the page, in the demo that keeps its books in this browser. Null in the app itself. */
export const inside = import.meta.env.MODE === 'browser' ? () => import('./browser/server.ts') : null
const send = async (url: string, init: RequestInit) => (inside ? (await inside()).send(url, init) : fetch(url, init))

/** Saves a copy of the open book as a file. */
export async function download() {
  const link = document.createElement('a'), backup = await api<{ exportedOn: string }>('export')
  link.href = URL.createObjectURL(new Blob([JSON.stringify(backup)], { type: 'application/json' }))
  link.download = `bahi-${openBook}-${backup.exportedOn}.json`
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
}

/** Talks to the server on this computer, turning its errors into readable ones. */
export async function request<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  let response: Response
  try {
    response = await send(`/api/${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  } catch {
    throw new Error('The app is not running. Start it again in the terminal, then reload.')
  }
  const data = await response.json().catch(() => ({ error: 'The server sent something unreadable.' }))
  // The session ended, so the sign in page takes over.
  if (response.status === 401) dispatchEvent(new Event('signed-out'))
  if (!response.ok) throw new Error(data.error)
  return data
}

/** Loads a path again whenever it or the version changes, keeping old data on screen meanwhile. */
export function useData<T>(path: string, version: number) {
  const [state, set] = useState<{ data: T | null; error: string | null }>({ data: null, error: null })
  useEffect(() => {
    let current = true
    api<T>(path).then((data) => current && set({ data, error: null }), (e: Error) => current && set((s) => ({ ...s, error: e.message })))
    return () => { current = false }
  }, [path, version])
  return state
}

export interface Route { page: string; params: URLSearchParams }
const readRoute = (): Route => {
  const [page, query] = location.hash.replace(/^#\/?/, '').split('?')
  return { page: page || 'month', params: new URLSearchParams(query) }
}
export const go = (page: string, params: Record<string, string | number | null | undefined> = {}) => {
  const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== null && v !== undefined && v !== '').map(([k, v]) => [k, String(v)]))
  location.hash = `/${page}${q.size ? `?${q}` : ''}`
}

/** The page in the address bar, so back, forward and bookmarks work. */
export function useRoute(): Route {
  const [route, set] = useState(readRoute)
  const update = useCallback(() => set(readRoute()), [])
  useEffect(() => { addEventListener('hashchange', update); return () => removeEventListener('hashchange', update) }, [update])
  return route
}
