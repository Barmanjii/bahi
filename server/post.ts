import { once } from 'node:events'
import { createInterface } from 'node:readline'
import type { Duplex } from 'node:stream'
import { connect } from 'node:tls'
import { randomUUID } from 'node:crypto'
import { bad } from './http.ts'

/** The Gmail account that sends, with a Google app password. */
export interface Sender { email: string; password: string }
export interface Letter { to: string; subject: string; text: string }
export type Send = (from: Sender, letter: Letter) => Promise<void>

/** One plain address. Nothing that could end a line or add a second person gets through. */
export const isEmail = (text: string) => text.length <= 100 && /^[\w.%+-]+@[a-z\d-]+(\.[a-z\d-]+)+$/i.test(text)

/** Sends one letter over an open connection to a mail server. */
export async function speak(line: Duplex, from: Sender, { to, subject, text }: Letter): Promise<void> {
  if (!isEmail(from.email) || !isEmail(to)) throw bad('That is not an email address.')
  const heard = createInterface({ input: line })[Symbol.asyncIterator]()
  const broken = once(line, 'close').then(() => { throw new Error('The mail server hung up.') })
  broken.catch(() => {})
  /** Says something, and waits for an answer that starts with the expected number. */
  const say = async (words: string | null, expected: string) => {
    if (words !== null) line.write(`${words}\r\n`)
    for (;;) {
      const next = await Promise.race([heard.next(), broken])
      if (next.done) throw new Error('The mail server hung up.')
      if (next.value[3] === '-') continue
      if (next.value.startsWith(expected)) return
      if (next.value.startsWith('535') || next.value.startsWith('534')) throw bad('Google did not accept that address and app password. An app password has 16 letters, and is not your normal password.')
      throw new Error(`The mail server answered ${next.value.slice(0, 120)}`)
    }
  }
  await say(null, '220')
  await say('EHLO localhost', '250')
  await say(`AUTH PLAIN ${Buffer.from(`\0${from.email}\0${from.password}`).toString('base64')}`, '235')
  await say(`MAIL FROM:<${from.email}>`, '250')
  await say(`RCPT TO:<${to}>`, '250')
  await say('DATA', '354')
  const body = Buffer.from(text).toString('base64').replace(/.{76}/g, '$&\r\n')
  await say([`From: Bahi <${from.email}>`, `To: <${to}>`, `Subject: ${subject}`, `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`, `Message-ID: <${randomUUID()}@bahi.invalid>`,
    'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', body, '.'].join('\r\n'), '250')
  line.write('QUIT\r\n')
}

/** Sends one letter through Gmail. */
export const sendByGmail: Send = async (from, letter) => {
  const line = connect({ host: 'smtp.gmail.com', port: 465, servername: 'smtp.gmail.com' })
  line.setTimeout(20_000, () => line.destroy())
  line.on('error', () => {})
  try { await speak(line, from, letter) } finally { line.destroy() }
}
