/**
 * Emits `public/sample-mood-board.pdf`: a vector mood board for exercising the
 * Venue Theme Decorator without sourcing a real one.
 *
 * It is built to test both halves of ingestion: large colour blocks give the
 * palette extractor something unambiguous to find, and a Helvetica text layer
 * (a Base-14 font, so nothing needs embedding) carries decor keywords for the
 * "From your mood board" suggestions.
 *
 * Run: node scripts/generate-sample-moodboard.mjs
 */
import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'sample-mood-board.pdf')

/** Palette the extractor should recover, as [r, g, b] in 0..1. */
const PALETTE = [
  [0.851, 0.541, 0.514], // terracotta
  [0.788, 0.639, 0.157], // antique gold
  [0.929, 0.898, 0.843], // ivory
  [0.435, 0.529, 0.478], // sage
  [0.298, 0.239, 0.282], // plum
  [0.694, 0.757, 0.808], // dusty blue
]

const KEYWORDS = [
  'Floral arch at the ceremony',
  'Chandelier over the dance floor',
  'Ivory drape along the back wall',
  'Velvet lounge sofa in the corner',
  'Long dining table with gold runner',
  'Candle light and uplighting',
]

const lines = ['1 J 1 j']

// Large swatch blocks across the top two rows.
PALETTE.forEach((rgb, index) => {
  const col = index % 3
  const row = Math.floor(index / 3)
  const x = 50 + col * 165
  const y = 520 - row * 150
  lines.push(`${rgb[0].toFixed(3)} ${rgb[1].toFixed(3)} ${rgb[2].toFixed(3)} rg`)
  lines.push(`${x} ${y} 150 135 re f`)
})

// A band of narrower accent stripes, so the extractor has to rank by area.
PALETTE.forEach((rgb, index) => {
  lines.push(`${rgb[0].toFixed(3)} ${rgb[1].toFixed(3)} ${rgb[2].toFixed(3)} rg`)
  lines.push(`${50 + index * 82} 380 78 60 re f`)
})

// Keyword text layer.
lines.push('0.12 0.11 0.13 rg')
lines.push('BT /F1 20 Tf 50 330 Td (Blush, Gold & Sage Wedding) Tj ET')
KEYWORDS.forEach((keyword, index) => {
  lines.push(`BT /F1 12 Tf 50 ${296 - index * 22} Td (${keyword}) Tj ET`)
})

const content = lines.join('\n')

const objects = [
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ' +
    '/Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
  `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`,
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
]

let pdf = '%PDF-1.4\n'
const offsets = []
objects.forEach((body, i) => {
  offsets.push(Buffer.byteLength(pdf, 'latin1'))
  pdf += `${i + 1} 0 obj\n${body}\nendobj\n`
})
const xref = Buffer.byteLength(pdf, 'latin1')
pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`
pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`

mkdirSync(dirname(OUT), { recursive: true })
writeFileSync(OUT, Buffer.from(pdf, 'latin1'))
console.log(
  `sample-mood-board.pdf  ${Buffer.byteLength(pdf, 'latin1')} bytes  ` +
    `${PALETTE.length} colours, ${KEYWORDS.length} keyword lines`,
)
