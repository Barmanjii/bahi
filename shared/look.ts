/** What a book looks like, and what it starts with. Add an option here and give it colours in style.css. */

export const COVERS = { red: 'Red', green: 'Green', blue: 'Blue', brown: 'Brown', plum: 'Plum', black: 'Black' } as const
export const PAPERS = { cream: 'Cream', white: 'White', squared: 'Squared' } as const
export const INKS = { blue: 'Blue', black: 'Black', green: 'Green', violet: 'Violet' } as const
export const PENS = { fountain: 'Fountain pen', ballpoint: 'Ballpoint', pencil: 'Pencil', none: 'No pen' } as const
export const LETTERS = { print: 'Print', script: 'Handwriting' } as const
export const STYLES = { thread: 'Gold thread', book: 'Paper book', digital: 'Digital' } as const

export interface Look {
  style: keyof typeof STYLES
  cover: keyof typeof COVERS
  paper: keyof typeof PAPERS
  ink: keyof typeof INKS
  pen: keyof typeof PENS
  letters: keyof typeof LETTERS
}

export const CHOICES: { [K in keyof Look]: { label: string; options: Record<Look[K], string> } } = {
  style: { label: 'Style', options: STYLES },
  cover: { label: 'Colour', options: COVERS },
  paper: { label: 'Paper', options: PAPERS },
  ink: { label: 'Ink', options: INKS },
  pen: { label: 'Pen', options: PENS },
  letters: { label: 'Lettering', options: LETTERS },
}

/** Ready made designs. New books start with the first one. */
export const DESIGNS: { name: string; look: Look }[] = [
  { name: 'Gold thread', look: { style: 'thread', cover: 'red', paper: 'cream', ink: 'blue', pen: 'fountain', letters: 'print' } },
  { name: 'Bahi khata', look: { style: 'book', cover: 'red', paper: 'cream', ink: 'blue', pen: 'fountain', letters: 'print' } },
  { name: 'Office ledger', look: { style: 'book', cover: 'green', paper: 'cream', ink: 'black', pen: 'ballpoint', letters: 'print' } },
  { name: 'School notebook', look: { style: 'book', cover: 'blue', paper: 'squared', ink: 'violet', pen: 'pencil', letters: 'print' } },
  { name: 'Black diary', look: { style: 'book', cover: 'black', paper: 'white', ink: 'black', pen: 'fountain', letters: 'print' } },
  { name: 'Digital', look: { style: 'digital', cover: 'blue', paper: 'white', ink: 'black', pen: 'none', letters: 'print' } },
]

export const PLAIN_LOOK = DESIGNS[0].look

/** Reads a look, using the default for anything missing or unknown. */
export function readLook(value: unknown): Look {
  const given = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
  const pick = <K extends keyof Look>(key: K): Look[K] => (Object.hasOwn(CHOICES[key].options, String(given[key])) ? given[key] as Look[K] : PLAIN_LOOK[key])
  return { style: pick('style'), cover: pick('cover'), paper: pick('paper'), ink: pick('ink'), pen: pick('pen'), letters: pick('letters') }
}

export const TEMPLATES = {
  personal: { name: 'Personal', about: 'Salary, rent, groceries, subscriptions, investments' },
  household: { name: 'Household', about: 'Shared home costs, school, help, repairs' },
  student: { name: 'Student', about: 'Pocket money, fees, books, hostel' },
  business: { name: 'Small business', about: 'Sales, stock, wages, shop rent, tax' },
  blank: { name: 'Blank', about: 'Only card bills and own transfers' },
} as const
export type Template = keyof typeof TEMPLATES

export interface Book { id: string; name: string; template: Template; look: Look }

/** The look as drawn. The digital style keeps only the colour, so going back to paper restores the other choices. */
export const drawn = (look: Look): Look => (look.style === 'digital' ? { style: 'digital', cover: look.cover, paper: 'white', ink: 'black', pen: 'none', letters: 'print' } : look)
