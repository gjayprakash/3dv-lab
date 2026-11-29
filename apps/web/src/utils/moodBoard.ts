/**
 * Turns an uploaded mood board PDF into a theme: a colour palette, a usable
 * texture, a thumbnail, and any decor the page's text hints at.
 *
 * This is a raster pipeline, unlike `pdfParser.ts` which reads vector operators
 * for floor plans. A mood board is a picture — photographs, swatches, collages
 * — so the colours live in pixels, not in path operators.
 */
import { getDocument } from 'pdfjs-dist'
import * as THREE from 'three'
import { isMobileViewport } from '../hooks/useBreakpoint'
import './pdfWorker'
import type { Swatch } from '../types/venue'
import { paletteFromPixels } from '@venue/shared'

export interface MoodBoardResult {
  readonly swatches: Swatch[]
  readonly texture: THREE.CanvasTexture
  readonly preview: string
  /** Downscaled JPEG for picker grids; the library lists these, not previews. */
  readonly thumbnail: string
  readonly pageCount: number
  /** Lowercased text layer, for keyword matching. Empty for image-only PDFs. */
  readonly text: string
}

export interface MoodBoardOptions {
  readonly pageNumber?: number
  readonly maxTextureSize?: number
  /** How many swatches to return at most. */
  readonly paletteSize?: number
}

/**
 * Used before any upload, and whenever extraction cannot find a usable palette.
 * A warm neutral set that reads as "venue" rather than arbitrary primaries.
 */
export const FALLBACK_PALETTE: readonly Swatch[] = [
  { hex: '#f3ece1', weight: 0.22 },
  { hex: '#d9c8a9', weight: 0.18 },
  { hex: '#c9a227', weight: 0.15 },
  { hex: '#b7c7bd', weight: 0.13 },
  { hex: '#cf6a5a', weight: 0.12 },
  { hex: '#6f8fbf', weight: 0.1 },
  { hex: '#5c6b7a', weight: 0.06 },
  { hex: '#2e3440', weight: 0.04 },
]

/** Longest edge of the picker thumbnail, in pixels. */
const THUMBNAIL_SIZE = 360
/**
 * The page raster on a phone.
 *
 * 1600² is 10 MB of texture before mipmaps, decoded in the tab that is also
 * running the venue; phones kill tabs for less. At 1024 the palette comes out
 * the same — it is sampled, not read pixel by pixel — and a board stretched
 * across a wall is seen from metres away in any case.
 */
const MOBILE_TEXTURE_SIZE = 1024

const DEFAULTS = {
  pageNumber: 1,
  maxTextureSize: 1600,
  paletteSize: 8,
} as const

export class MoodBoardError extends Error {
  public constructor(message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'MoodBoardError'
  }
}

/** The canvas's colours, by the one algorithm the server uses after a scan. */
function extractPalette(context: CanvasRenderingContext2D, width: number, height: number, paletteSize: number): Swatch[] {
  const { data } = context.getImageData(0, 0, width, height)
  return paletteFromPixels([{ data, channels: 4 }], paletteSize)
}

/**
 * A small JPEG of the rendered page.
 *
 * Drawn from the full-resolution canvas rather than re-rendering the PDF: the
 * picker only needs something recognisable, and a second render pass would cost
 * far more than a downscale.
 */
function makeThumbnail(source: HTMLCanvasElement): string {
  const scale = THUMBNAIL_SIZE / Math.max(source.width, source.height)
  // Never upscale a page that is already smaller than the thumbnail.
  const ratio = Math.min(scale, 1)
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(source.width * ratio))
  canvas.height = Math.max(1, Math.round(source.height * ratio))
  const context = canvas.getContext('2d')
  if (!context) return source.toDataURL('image/jpeg', 0.6)
  context.imageSmoothingQuality = 'high'
  context.drawImage(source, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', 0.72)
}

function toArrayBuffer(source: File | ArrayBuffer): Promise<ArrayBuffer> | ArrayBuffer {
  return source instanceof ArrayBuffer ? source : source.arrayBuffer()
}

export async function extractMoodBoard(
  source: File | ArrayBuffer,
  options: MoodBoardOptions = {},
): Promise<MoodBoardResult> {
  const pageNumber = options.pageNumber ?? DEFAULTS.pageNumber
  const maxTextureSize =
    options.maxTextureSize ?? (isMobileViewport() ? MOBILE_TEXTURE_SIZE : DEFAULTS.maxTextureSize)
  const paletteSize = options.paletteSize ?? DEFAULTS.paletteSize

  const data = await toArrayBuffer(source)
  // `destroy()` is on the loading task, not the document proxy; holding the
  // task guarantees the worker is torn down even when rendering throws.
  const loadingTask = getDocument({ data })

  try {
    const pdf = await loadingTask.promise
    if (pageNumber < 1 || pageNumber > pdf.numPages) {
      throw new MoodBoardError(`Page ${pageNumber} is out of range (document has ${pdf.numPages}).`)
    }

    const page = await pdf.getPage(pageNumber)
    const base = page.getViewport({ scale: 1 })
    const scale = maxTextureSize / Math.max(base.width, base.height)
    const viewport = page.getViewport({ scale })

    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.floor(viewport.width))
    canvas.height = Math.max(1, Math.floor(viewport.height))

    // `willReadFrequently` — the palette pass reads the whole buffer back.
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) throw new MoodBoardError('Could not acquire a 2D canvas context.')

    // PDFs paint no background of their own.
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, canvas.width, canvas.height)

    await page.render({ canvas, canvasContext: context, viewport }).promise

    const swatches = extractPalette(context, canvas.width, canvas.height, paletteSize)

    // Image-only boards have no text layer; that is expected, not an error.
    let text = ''
    try {
      const content = await page.getTextContent()
      text = content.items
        .map((item) => ('str' in item ? item.str : ''))
        .join(' ')
        .toLowerCase()
    } catch {
      text = ''
    }

    const preview = canvas.toDataURL('image/jpeg', 0.75)
    const thumbnail = makeThumbnail(canvas)
    page.cleanup()

    const texture = new THREE.CanvasTexture(canvas)
    texture.colorSpace = THREE.SRGBColorSpace
    texture.anisotropy = 8
    texture.wrapS = THREE.RepeatWrapping
    texture.wrapT = THREE.RepeatWrapping
    texture.needsUpdate = true

    return { swatches, texture, preview, thumbnail, pageCount: pdf.numPages, text }
  } catch (cause) {
    if (cause instanceof MoodBoardError) throw cause
    throw new MoodBoardError(
      cause instanceof Error ? cause.message : 'Could not read that PDF.',
      { cause },
    )
  } finally {
    await loadingTask.destroy()
  }
}

/**
 * Rebuilds a wall/floor texture from a stored data URL.
 *
 * `THREE.CanvasTexture` needs a canvas, and both the library and a saved scene
 * hold the page as a JPEG data URL, so the image is decoded and painted once.
 * Returns null rather than throwing: a missing texture costs only the "apply
 * mood board image" option, which must not fail opening a project.
 */
export async function textureFromDataUrl(dataUrl: string): Promise<THREE.CanvasTexture | null> {
  try {
    const image = new Image()
    // A bucket URL is another origin; without this the canvas is tainted and
    // WebGL refuses the texture. A data URL ignores the flag.
    if (!dataUrl.startsWith('data:')) image.crossOrigin = 'anonymous'
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve()
      image.onerror = () => reject(new Error('Could not decode the mood board image.'))
      image.src = dataUrl
    })

    const canvas = document.createElement('canvas')
    canvas.width = image.naturalWidth
    canvas.height = image.naturalHeight
    const context = canvas.getContext('2d')
    if (!context) return null
    context.drawImage(image, 0, 0)

    const texture = new THREE.CanvasTexture(canvas)
    texture.colorSpace = THREE.SRGBColorSpace
    texture.anisotropy = 8
    texture.wrapS = THREE.RepeatWrapping
    texture.wrapT = THREE.RepeatWrapping
    texture.needsUpdate = true
    return texture
  } catch {
    return null
  }
}
