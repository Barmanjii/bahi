import type { Piece } from '../../shared/pdf.ts'

/** Thrown when a PDF needs a password, or when the one given is wrong. */
export class Locked extends Error {
  readonly wrong: boolean
  constructor(wrong: boolean) { super(wrong ? 'That password did not open the file. Try again.' : 'This PDF needs its password.'); this.wrong = wrong }
}

/** The text of a PDF with its place on each page. The file and its password never leave this page. */
export async function piecesOf(file: Uint8Array, password: string): Promise<Piece[][]> {
  // Loaded only when someone picks a PDF, because it is larger than the rest of the app.
  const [pdfjs, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')])
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default
  // The reader takes over the bytes it is given, and a second try with another password needs them again.
  const task = pdfjs.getDocument({ data: file.slice(), password, useWasm: false, disableFontFace: true, verbosity: 0 })
  try {
    const pdf = await task.promise
    if (pdf.numPages > 300) throw new Error('This PDF has over 300 pages. Choose a shorter one.')
    const pages: Piece[][] = []
    for (let n = 1; n <= pdf.numPages; n++) {
      const { items } = await (await pdf.getPage(n)).getTextContent()
      pages.push(items.flatMap((i) => ('str' in i ? [{ text: i.str, x: i.transform[4], y: i.transform[5], width: i.width }] : [])))
    }
    return pages
  } catch (error) {
    const { name, code } = error as { name?: string; code?: number }
    if (name === 'PasswordException') throw new Locked(code === pdfjs.PasswordResponses.INCORRECT_PASSWORD)
    if (name === 'InvalidPDFException') throw new Error('This file is damaged or is not a PDF.')
    throw error
  } finally { await task.destroy() }
}
