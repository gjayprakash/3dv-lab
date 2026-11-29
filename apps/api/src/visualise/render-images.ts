import sharp from 'sharp'

/**
 * The pictures a render sends and gets back, sized for the model.
 *
 * A reference bigger than about a thousand pixels is downsampled by the
 * provider anyway, and not kindly; a clean 1024 beats a mangled 4000. The
 * output is asked for in the nearest shape the model makes and then cropped
 * back to the venue's exact ratio, so the divider on the canvas lines up
 * pillar for pillar — never letterboxed, which would pass a different frame
 * off as a comparison.
 */
const REFERENCE_LONG_EDGE = 1024
const REFERENCE_JPEG_QUALITY = 85

/** The output shapes Gemini's image models make; a venue's ratio is snapped to the nearest. */
export const GEMINI_ASPECTS: readonly string[] = ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9']

export async function shrinkReference(image: Buffer): Promise<Buffer> {
  return sharp(image)
    .rotate()
    .resize({ width: REFERENCE_LONG_EDGE, height: REFERENCE_LONG_EDGE, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: REFERENCE_JPEG_QUALITY, mozjpeg: true })
    .toBuffer()
}

/** "3:2" for a 1536×1024 venue; the closest of `supported` by ratio. */
export function snapAspect(aspect: { readonly width: number; readonly height: number }, supported: readonly string[] = GEMINI_ASPECTS): string {
  const wanted = aspect.width / aspect.height
  let best = supported[0] ?? '1:1'
  let bestDistance = Number.POSITIVE_INFINITY
  for (const entry of supported) {
    const [w, h] = entry.split(':').map(Number)
    if (!w || !h) continue
    const distance = Math.abs(Math.log(w / h) - Math.log(wanted))
    if (distance < bestDistance) {
      best = entry
      bestDistance = distance
    }
  }
  return best
}

/**
 * The picture at the venue's exact ratio: the largest centred window of that
 * shape, cut from what the model returned. A 3:2 answer to a 1536×1024 venue
 * loses nothing; a 4:3 answer to a 3:2 venue loses a sliver top and bottom.
 */
export async function cropToAspect(image: Buffer, aspect: { readonly width: number; readonly height: number }): Promise<Buffer> {
  const { width, height } = await sharp(image).metadata()
  if (!width || !height) return image
  const wanted = aspect.width / aspect.height
  const actual = width / height
  if (Math.abs(actual - wanted) / wanted <= 0.005) return image
  const cropWidth = actual > wanted ? Math.round(height * wanted) : width
  const cropHeight = actual > wanted ? height : Math.round(width / wanted)
  return sharp(image)
    .extract({ left: Math.floor((width - cropWidth) / 2), top: Math.floor((height - cropHeight) / 2), width: cropWidth, height: cropHeight })
    .toBuffer()
}

/**
 * How many reference pictures a render may carry beside the venue.
 *
 * The gateway's `mix` operation caps at three, but the default edit took
 * twelve on a real board — six pages and six pieces, fifteen thousand input
 * tokens — and gave the densest, most faithful look of the probe. Google
 * documents fourteen inputs for these models; twelve references and the
 * venue keep one in hand. Anything past it is dropped from the end, so the
 * order the worker builds is the order of importance: pages first, pieces
 * after.
 */
export const MAX_REFERENCES = 12

/**
 * The mood board as one picture: its pages side by side, the way the board
 * itself is a set of pages. A grid rather than a strip, so each page keeps
 * enough pixels to read a chair from, and at most six, past which they do
 * not. The founder's good result came from the whole PDF; this is the
 * closest one reference slot can carry.
 */
export async function contactSheet(pages: readonly Buffer[], edge = REFERENCE_LONG_EDGE): Promise<Buffer> {
  const chosen = pages.slice(0, 6)
  if (chosen.length === 0) throw new Error('A contact sheet needs at least one page.')
  if (chosen.length === 1) return shrinkReference(chosen[0]!)
  const columns = chosen.length <= 2 ? 2 : chosen.length <= 4 ? 2 : 3
  const rows = Math.ceil(chosen.length / columns)
  const cell = { width: Math.floor(edge / columns), height: Math.floor((edge * 0.66) / rows) }
  const tiles = await Promise.all(
    chosen.map(async (page, index) => ({
      input: await sharp(page).rotate().resize({ width: cell.width - 8, height: cell.height - 8, fit: 'inside', withoutEnlargement: true }).flatten({ background: '#ffffff' }).toBuffer(),
      left: (index % columns) * cell.width + 4,
      top: Math.floor(index / columns) * cell.height + 4,
    })),
  )
  return sharp({ create: { width: cell.width * columns, height: cell.height * rows, channels: 3, background: '#f4f1ec' } })
    .composite(tiles)
    .jpeg({ quality: REFERENCE_JPEG_QUALITY, mozjpeg: true })
    .toBuffer()
}
