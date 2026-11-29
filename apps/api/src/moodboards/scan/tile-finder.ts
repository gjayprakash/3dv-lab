/**
 * Finding the pictures on a collage page.
 *
 * Some boards are a single sheet: a hero shot, a palette, and a grid of small
 * captioned tiles. There is one page and a dozen objects on it, so the page
 * cannot be the unit — and asking a vision model where each tile sits gives
 * boxes it has guessed, which is how a chandelier ends up cropped from a
 * caption.
 *
 * The page itself already says where they are. Tiles sit on the sheet's own
 * colour, so anything that is not that colour is content; eroding the result
 * rubs out caption text and the hairline rules under section headings, which
 * are what otherwise weld neighbouring tiles into one blob. What survives is
 * photographs, and their exact rectangles. Nothing is guessed and nothing is
 * paid for.
 */

export interface TileBox {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

export interface Raster {
  readonly data: Uint8Array | Buffer
  readonly width: number
  readonly height: number
  readonly channels: number
}

/** Passes of erosion: enough to erase 10pt type and a 1px rule, not a photograph. */
const ERODE = 3
/** Below this a tile is a bullet or a border artefact rather than a picture. */
const MIN_SIDE = 52
/** A photograph fills its box; a caption only marks it. */
const MIN_FILL = 0.7
/** A photograph varies. A colour swatch or a flat panel does not. */
const MIN_VARIANCE = 240
/** How close to one of the page's own colours still counts as the page. */
const GROUND_TOLERANCE = 46
/** A colour has to cover this much of the sheet to be one the sheet is made of. */
const GROUND_SHARE = 0.02
/** Below this a page is not a grid of tiles, whatever else it is. */
export const COLLAGE_MIN_TILES = 4

/**
 * The sheet's own colours: the light shades it is mostly made of.
 *
 * Plural because a sheet is often a card on a page, two creams a few values
 * apart, and the gutters between tiles are whichever one is underneath. Light
 * only, so a dark title panel is read as something on the page rather than the
 * page itself.
 */
function grounds(raster: Raster): number[][] {
  const { data, width, height, channels } = raster
  const counts = new Map<number, number>()
  for (let i = 0; i < width * height; i += 1) {
    const o = i * channels
    const key = (((data[o] ?? 0) >> 3) << 10) | (((data[o + 1] ?? 0) >> 3) << 5) | ((data[o + 2] ?? 0) >> 3)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return [...counts.entries()]
    .filter(([, n]) => n / (width * height) >= GROUND_SHARE)
    .map(([key]) => [((key >> 10) & 31) << 3, ((key >> 5) & 31) << 3, (key & 31) << 3])
    .filter(([r = 0, g = 0, b = 0]) => Math.min(r, g, b) >= 196)
}

function contentMask(raster: Raster, bgs: readonly number[][]): Uint8Array {
  const { data, width, height, channels } = raster
  const mask = new Uint8Array(width * height)
  for (let i = 0; i < width * height; i += 1) {
    const o = i * channels
    let ground = false
    for (const bg of bgs) {
      const d = Math.abs((data[o] ?? 0) - (bg[0] ?? 0)) + Math.abs((data[o + 1] ?? 0) - (bg[1] ?? 0)) + Math.abs((data[o + 2] ?? 0) - (bg[2] ?? 0))
      if (d <= GROUND_TOLERANCE) { ground = true; break }
    }
    mask[i] = ground ? 0 : 1
  }
  return mask
}

function erode(mask: Uint8Array, width: number, height: number, times: number): Uint8Array {
  let current = mask
  for (let pass = 0; pass < times; pass += 1) {
    const next = new Uint8Array(width * height)
    for (let y = 1; y < height - 1; y += 1) {
      for (let x = 1; x < width - 1; x += 1) {
        const i = y * width + x
        next[i] = current[i] && current[i - 1] && current[i + 1] && current[i - width] && current[i + width] ? 1 : 0
      }
    }
    current = next
  }
  return current
}

interface Blob { minX: number; maxX: number; minY: number; maxY: number }

/** Bounding boxes of the connected shapes left after erosion. Iterative: a page-sized recursion overflows. */
function blobs(mask: Uint8Array, width: number, height: number): Blob[] {
  const seen = new Uint8Array(width * height)
  const stack = new Int32Array(width * height)
  const out: Blob[] = []
  for (let seed = 0; seed < width * height; seed += 1) {
    if (!mask[seed] || seen[seed]) continue
    let top = 0
    stack[top++] = seed
    seen[seed] = 1
    let minX = width, maxX = 0, minY = height, maxY = 0
    while (top > 0) {
      const i = stack[--top] ?? 0
      const x = i % width
      const y = (i / width) | 0
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
      if (x > 0 && mask[i - 1] && !seen[i - 1]) { seen[i - 1] = 1; stack[top++] = i - 1 }
      if (x < width - 1 && mask[i + 1] && !seen[i + 1]) { seen[i + 1] = 1; stack[top++] = i + 1 }
      if (y > 0 && mask[i - width] && !seen[i - width]) { seen[i - width] = 1; stack[top++] = i - width }
      if (y < height - 1 && mask[i + width] && !seen[i + width]) { seen[i + width] = 1; stack[top++] = i + width }
    }
    out.push({ minX, maxX, minY, maxY })
  }
  return out
}

/** How much the light in a box varies, sampled. Flat things score near zero. */
function variance(raster: Raster, box: TileBox): number {
  const { data, width, channels } = raster
  let n = 0, sum = 0, sumSq = 0
  for (let y = box.y; y < box.y + box.h; y += 2) {
    for (let x = box.x; x < box.x + box.w; x += 2) {
      const o = (y * width + x) * channels
      const v = ((data[o] ?? 0) + (data[o + 1] ?? 0) + (data[o + 2] ?? 0)) / 3
      sum += v
      sumSq += v * v
      n += 1
    }
  }
  if (n === 0) return 0
  return sumSq / n - (sum / n) ** 2
}

/** The pictures on a page, in reading order. Empty when the page is not a grid of them. */
export function findTiles(raster: Raster): TileBox[] {
  const { width, height } = raster
  if (width < MIN_SIDE || height < MIN_SIDE) return []

  const bgs = grounds(raster)
  if (bgs.length === 0) return []
  const mask = contentMask(raster, bgs)

  const kept: TileBox[] = []
  for (const blob of blobs(erode(mask, width, height, ERODE), width, height)) {
    // Erosion took a few pixels off every side; give them back.
    const x = Math.max(0, blob.minX - ERODE)
    const y = Math.max(0, blob.minY - ERODE)
    const w = Math.min(width - x, blob.maxX - blob.minX + 1 + ERODE * 2)
    const h = Math.min(height - y, blob.maxY - blob.minY + 1 + ERODE * 2)
    if (w < MIN_SIDE || h < MIN_SIDE) continue

    let on = 0
    for (let yy = y; yy < y + h; yy += 1) for (let xx = x; xx < x + w; xx += 1) if (mask[yy * width + xx]) on += 1
    if (on / (w * h) < MIN_FILL) continue

    const box = { x, y, w, h }
    if (variance(raster, box) < MIN_VARIANCE) continue
    kept.push(box)
  }
  return kept.sort((a, b) => a.y - b.y || a.x - b.x)
}
