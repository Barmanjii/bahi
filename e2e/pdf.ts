import { createCipheriv, createHash } from 'node:crypto'

/** The statement that the tests open. It is made here from made up lines, because no PDF may be kept in this repository. */
const LINES: [number, string][][] = [
  [[40, 'Date'], [110, 'Narration'], [340, 'Withdrawal Amt.'], [430, 'Deposit Amt.'], [510, 'Balance']],
  [[110, 'Opening balance'], [510, '50,000.00']],
  [[40, '02/11/26'], [110, 'UPI/DOSA CORNER'], [360, '250.00'], [510, '49,750.00']],
  [[110, 'PAYMENT FROM PHONE']],
  [[40, '03/11/26'], [110, 'ACME SALARY'], [440, '90,000.00'], [510, '1,39,750.00']],
  [[40, '03/11/26'], [110, 'FRESH BASKET'], [360, '1,234.50'], [510, '1,38,515.50']],
  [[40, '05/11/26'], [110, 'HOME LOAN EMI'], [360, '8,000.00'], [510, '1,30,515.50']],
  [[40, '09/11/26'], [110, 'REFUND KITE SHOP'], [440, '450.00'], [510, '1,30,965.50']],
]

const sha = (...parts: Buffer[]) => createHash('sha256').update(Buffer.concat(parts)).digest()
const aes = (key: Buffer, iv: Buffer, data: Buffer, pad: boolean) => { const c = createCipheriv('aes-256-cbc', key, iv).setAutoPadding(pad); return Buffer.concat([c.update(data), c.final()]) }

/** A one page statement that opens with the given word, locked the way PDF 1.7 does it with AES. */
export function lockedStatement(word: string): Buffer {
  const opens = Buffer.from(word), none = Buffer.alloc(16), file = Buffer.alloc(32, 7), salt = (n: number) => Buffer.alloc(8, n)
  const lock = (a: number, more: Buffer) => [Buffer.concat([sha(opens, salt(a), more), salt(a), salt(a + 1)]), aes(sha(opens, salt(a + 1), more), none, file, false)]
  const [u, ue] = lock(1, Buffer.alloc(0)), [o, oe] = lock(3, u)
  const text = LINES.flatMap((line, i) => line.map(([x, t]) => `BT /F 9 Tf ${x} ${700 - i * 14} Td (${t}) Tj ET`)).join('\n')
  const page = Buffer.concat([none, aes(file, none, Buffer.from(text), true)]), hex = (b: Buffer) => `<${b.toString('hex')}>`
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F 5 0 R >> >> >>',
    `<< /Length ${page.length} >>\nstream\n${page.toString('latin1')}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Filter /Standard /V 5 /R 5 /Length 256 /P -4 /U ${hex(u)} /UE ${hex(ue)} /O ${hex(o)} /OE ${hex(oe)} /Perms ${hex(none)} /CF << /StdCF << /CFM /AESV3 /AuthEvent /DocOpen /Length 32 >> >> /StmF /StdCF /StrF /StdCF >>`,
  ]
  let out = '%PDF-1.7\n'
  const starts = objects.map((body, i) => { const at = out.length; out += `${i + 1} 0 obj\n${body}\nendobj\n`; return at })
  const table = out.length
  out += `xref\n0 7\n0000000000 65535 f \n${starts.map((s) => `${String(s).padStart(10, '0')} 00000 n \n`).join('')}`
  return Buffer.from(`${out}trailer\n<< /Size 7 /Root 1 0 R /Encrypt 6 0 R /ID [${hex(none)} ${hex(none)}] >>\nstartxref\n${table}\n%%EOF`, 'latin1')
}
