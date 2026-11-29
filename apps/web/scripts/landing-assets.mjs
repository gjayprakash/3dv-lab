/**
 * The landing page's pictures, in every size and format it serves.
 *
 * The sources in `assets-src/landing` are real product output — venue
 * photographs and the looks Visualise made from them, exported from the app
 * itself. This turns each one into the widths its slot actually uses, in AVIF,
 * WebP and JPEG, and writes a manifest so the components can carry correct
 * `width`/`height` attributes and never shift the layout.
 *
 * Run it when a source changes, not on every build: the output is committed,
 * because a landing page should not depend on an image pipeline succeeding in
 * CI to have pictures.
 *
 *   npm run landing:assets -w @venue/web
 *
 * `sharp` comes from the workspace root, where the API already depends on it.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SOURCE = path.join(web, 'assets-src/landing')
const OUT = path.join(web, 'public/landing')

/** Quality settings: chosen so a 1600px venue photo lands near 120 KB in AVIF. */
const AVIF = { quality: 52, effort: 6 }
const WEBP = { quality: 74 }
const JPEG = { quality: 78, mozjpeg: true, progressive: true }

/**
 * Every picture the page serves, and the widths its slot uses.
 *
 * The widths are the rendered CSS width at 1× and 2×, not arbitrary steps: a
 * `srcset` of sizes nothing asks for is bytes in the repository and nothing
 * else.
 */
const PICTURES = [
  { file: 'lawn-bare.jpg', widths: [480, 800, 1200, 1600] },
  { file: 'lawn-maroon.jpg', widths: [480, 800, 1200, 1600] },
  { file: 'lawn-crystal.jpg', widths: [480, 640, 1200] },
  { file: 'lawn-lanterns.jpg', widths: [480, 640, 1200] },
  { file: 'lawn-ivory.jpg', widths: [480, 640, 1200] },
  { file: 'lawn-garden.jpg', widths: [480, 640, 1200] },
  { file: 'hall-bare.jpg', widths: [640, 1200] },
  { file: 'hall-dressed.jpg', widths: [640, 1200] },
  { file: 'walk-poster.jpg', widths: [540] },
  // Captures of the signed-in product. Only someone with an account can take
  // them, so they are optional: the page lays itself out without them.
  { file: 'step-upload.png', widths: [800, 1400], optional: true },
  { file: 'step-theme.png', widths: [800, 1400], optional: true },
  { file: 'step-generate.png', widths: [800, 1400], optional: true },
  { file: 'step-result.png', widths: [800, 1400], optional: true },
  { file: 'studio-plan.png', widths: [800, 1400], optional: true },
  { file: 'studio-room.png', widths: [800, 1400], optional: true },
]

/** The link-unfurl card: the bare venue and its dressed self, side by side. */
const OG = { left: 'lawn-bare.jpg', right: 'lawn-maroon.jpg', out: 'og.jpg', width: 1200, height: 630 }

async function derive(entry) {
  const from = path.join(SOURCE, entry.file)
  let input
  try {
    input = await readFile(from)
  } catch (cause) {
    if (entry.optional) {
      console.log(`  ${entry.file.padEnd(22)} skipped (not supplied)`)
      return null
    }
    throw cause
  }
  const base = entry.file.replace(/\.(jpg|jpeg|png)$/i, '')
  const meta = await sharp(input).metadata()
  const ratio = (meta.height ?? 1) / (meta.width ?? 1)
  const widths = entry.widths.filter((width) => width <= (meta.width ?? width))
  if (widths.length === 0) widths.push(meta.width ?? entry.widths[0])
  for (const width of widths) {
    const resized = sharp(input).resize({ width, withoutEnlargement: true })
    await Promise.all([
      resized.clone().avif(AVIF).toFile(path.join(OUT, `${base}-${width}.avif`)),
      resized.clone().webp(WEBP).toFile(path.join(OUT, `${base}-${width}.webp`)),
      resized.clone().jpeg(JPEG).toFile(path.join(OUT, `${base}-${width}.jpg`)),
    ])
  }
  const widest = widths[widths.length - 1]
  console.log(`  ${entry.file.padEnd(22)} ${widths.join(', ')}`)
  return [base, { widths, width: widest, height: Math.round(widest * ratio) }]
}

/** The two halves of the story in one 1200×630 card, with a hairline between them. */
async function openGraph() {
  const half = Math.round(OG.width / 2)
  const cover = async (file) =>
    sharp(await readFile(path.join(SOURCE, file)))
      .resize({ width: half, height: OG.height, fit: 'cover', position: 'centre' })
      .toBuffer()
  const [left, right] = await Promise.all([cover(OG.left), cover(OG.right)])
  await sharp({ create: { width: OG.width, height: OG.height, channels: 3, background: '#0d1014' } })
    .composite([
      { input: left, left: 0, top: 0 },
      { input: right, left: half, top: 0 },
      { input: { create: { width: 2, height: OG.height, channels: 3, background: '#e0b64a' } }, left: half - 1, top: 0 },
    ])
    .jpeg({ quality: 82, mozjpeg: true })
    .toFile(path.join(OUT, OG.out))
  console.log(`  ${OG.out.padEnd(22)} ${OG.width}×${OG.height}`)
}

/**
 * The manifest as a typed module rather than a JSON fetch: the components
 * need each picture's intrinsic size to reserve its space before it loads,
 * and a size that arrives after first paint is a layout shift.
 */
async function manifest(entries) {
  const body = entries
    .map(([name, { widths, width, height }]) => `  '${name}': { widths: [${widths.join(', ')}], width: ${width}, height: ${height} },`)
    .join('\n')
  await writeFile(
    path.join(web, 'src/pages/landing/pictures.ts'),
    `/**\n * Generated by \`npm run landing:assets\`. Do not edit by hand.\n *\n * Each entry is one picture in \`public/landing\`: the widths it was rendered\n * at, and the intrinsic size of the widest, so a slot can reserve its space.\n */\nexport interface LandingPicture {\n  readonly widths: readonly number[]\n  readonly width: number\n  readonly height: number\n}\n\nexport const PICTURES = {\n${body}\n} as const satisfies Record<string, LandingPicture>\n\nexport type PictureName = keyof typeof PICTURES\n`,
  )
}

await mkdir(OUT, { recursive: true })
console.log('landing assets →', path.relative(process.cwd(), OUT))
const entries = (await Promise.all(PICTURES.map(derive))).filter(Boolean)
await openGraph()
await manifest(entries)
console.log(`  pictures.ts            ${entries.length} pictures`)
