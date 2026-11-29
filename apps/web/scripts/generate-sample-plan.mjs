/**
 * Emits `public/sample-floor-plan.pdf`: a small vector apartment plan used to
 * demo the app without hunting for a CAD export.
 *
 * It deliberately exercises every branch of the parser: `re` rectangles (which
 * pdf.js expands into moveTo + lineTo + closePath), plain `m`/`l` polylines,
 * and a Bezier door swing that the parser is expected to *skip* rather than
 * turn into a curved wall.
 */
import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'sample-floor-plan.pdf')

// Page is US Letter; the plan occupies a 492 x 372 pt envelope.
const X0 = 60
const Y0 = 60
const X1 = 552
const Y1 = 432

/** Straight wall runs: [x1, y1, x2, y2]. Gaps in the runs are doorways. */
const WALLS = [
  // Vertical spine at x=300, with a 40 pt doorway at y=150..190.
  [300, Y0, 300, 150],
  [300, 190, 300, 250],
  // Corridor wall at y=250 with a doorway at x=150..190.
  [X0, 250, 150, 250],
  [190, 250, 300, 250],
  // Bedroom divider.
  [300, 250, 300, Y1],
  [420, 250, 420, Y1],
  // Bathroom block, bottom right.
  [420, Y0, 420, 160],
  [420, 160, X1, 160],
]

const lines = [
  '2 w',          // 2 pt stroke
  '0 G',          // black stroke
  // Outer shell as a rectangle: exercises the `re` path.
  `${X0} ${Y0} ${X1 - X0} ${Y1 - Y0} re S`,
  ...WALLS.map(([x1, y1, x2, y2]) => `${x1} ${y1} m ${x2} ${y2} l S`),
  // Door swing arc. The parser skips curves by default, so this must NOT become
  // a wall — it is here precisely to prove that.
  '0.5 w',
  '300 150 m 322 150 340 168 340 190 c S',
]

const content = lines.join('\n')

const objects = [
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << >> /Contents 4 0 R >>',
  `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`,
]

let pdf = '%PDF-1.4\n'
/** @type {number[]} byte offset of each object, for the xref table. */
const offsets = []
objects.forEach((body, i) => {
  offsets.push(Buffer.byteLength(pdf, 'latin1'))
  pdf += `${i + 1} 0 obj\n${body}\nendobj\n`
})

const xrefOffset = Buffer.byteLength(pdf, 'latin1')
pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`
pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`

mkdirSync(dirname(OUT), { recursive: true })
writeFileSync(OUT, Buffer.from(pdf, 'latin1'))
console.log(`sample-floor-plan.pdf  ${Buffer.byteLength(pdf, 'latin1')} bytes  ${WALLS.length + 1} wall runs + 1 door arc`)
