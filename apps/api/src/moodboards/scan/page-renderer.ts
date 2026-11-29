import { Injectable, Logger } from '@nestjs/common'
import { createCanvas } from '@napi-rs/canvas'
import sharp from 'sharp'

/** The long edge every page is rendered to. Enough for a vision model to read a chair; small enough to send. */
const LONG_EDGE = 1600
/** pdf.js image kinds, as channel counts: grayscale, RGB, RGBA. */
const CHANNELS: Record<number, 1 | 3 | 4> = { 1: 1, 2: 3, 3: 4 }

export interface RenderedPage {
  /** 1-based, as a reader would count them. */
  readonly page: number
  readonly png: Buffer
  readonly width: number
  readonly height: number
  /**
   * The page's own artwork, lifted from the file rather than redrawn.
   *
   * A mood board page is a picture with a caption over it, and the caption is
   * drawn as text. Rendering gives both; taking the embedded image gives the
   * picture alone, at whatever resolution the designer placed it at, with no
   * caption and no white margin to crop away. Null when the page draws its
   * content some other way — vector art, or a page of pure text.
   */
  readonly artwork: Buffer | null
}

/**
 * A stored PDF, one page at a time, as pixels.
 *
 * The browser already rasterises page 1 at upload for the palette and the
 * wall texture, but a scan needs every page and cannot ask the browser for
 * them — the upload is long finished. So the pages are rendered here, from
 * the PDF in the bucket, with the same engine the client uses so a page looks
 * the same on both sides.
 *
 * Rendered lazily, one page at a time: a twenty-page board at this size is
 * over a hundred megabytes of bitmap if they are all held at once, and each
 * page is finished with before the next is drawn.
 */
@Injectable()
export class PageRenderer {
  private readonly logger = new Logger(PageRenderer.name)

  /**
   * Renders up to `limit` pages, handing each to `onPage` as it is drawn.
   *
   * Returns how many pages the document actually has, which is not always
   * what the board's row claims — the row records what the browser counted at
   * upload, and a replaced file could disagree.
   */
  async render(pdf: Buffer, limit: number, onPage: (page: RenderedPage) => Promise<void>): Promise<number> {
    // The legacy build is the one that runs outside a browser; the default
    // build assumes DOM APIs that do not exist here.
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
    // No network options are passed: a mood board is a document from a
    // stranger, and a renderer that fetches what the file tells it to is a
    // renderer that fetches what an attacker tells it to.
    const task = getDocument({ data: new Uint8Array(pdf), useSystemFonts: true })

    try {
      const document = await task.promise
      const pages = Math.min(document.numPages, Math.max(0, limit))
      for (let number = 1; number <= pages; number += 1) {
        const rendered = await this.renderPage(document, number)
        if (rendered) await onPage(rendered)
      }
      return document.numPages
    } finally {
      // `destroy` is on the loading task, not the document: holding the task
      // is what guarantees the worker is torn down even when a page throws.
      await task.destroy()
    }
  }

  /** One page, or null when it cannot be drawn — a broken page is not a broken board. */
  private async renderPage(document: { getPage: (n: number) => Promise<PdfPage> }, number: number): Promise<RenderedPage | null> {
    try {
      const page = await document.getPage(number)
      const base = page.getViewport({ scale: 1 })
      const scale = LONG_EDGE / Math.max(base.width, base.height)
      const viewport = page.getViewport({ scale })
      const width = Math.max(1, Math.floor(viewport.width))
      const height = Math.max(1, Math.floor(viewport.height))

      const canvas = createCanvas(width, height)
      const context = canvas.getContext('2d')
      // PDFs paint no background of their own, and a transparent page would
      // read as an empty card.
      context.fillStyle = '#ffffff'
      context.fillRect(0, 0, width, height)
      await page.render({ canvas, canvasContext: context, viewport } as never).promise
      // After rendering: that is what resolves the page's image objects.
      const artwork = await this.artworkOf(page, number)
      page.cleanup()

      return { page: number, png: canvas.toBuffer('image/png'), width, height, artwork }
    } catch (cause) {
      this.logger.warn(`page ${number}: ${cause instanceof Error ? cause.message : String(cause)}`)
      return null
    }
  }

  /**
   * The largest raster image the page paints, as a PNG.
   *
   * Largest because a page carries its artwork and sometimes a logo or a rule
   * beside it, and the artwork is the big one. Null on anything unexpected:
   * the caller still has the rendered page, so a page whose image cannot be
   * lifted costs a tidier picture, never the page.
   */
  private async artworkOf(page: PdfPage, number: number): Promise<Buffer | null> {
    try {
      const { OPS } = await import('pdfjs-dist/legacy/build/pdf.mjs')
      const ops = await page.getOperatorList()

      let best: PdfImage | null = null
      for (let i = 0; i < ops.fnArray.length; i += 1) {
        const fn = ops.fnArray[i]
        if (fn !== OPS.paintImageXObject) continue
        const name = ops.argsArray[i]?.[0]
        if (typeof name !== 'string') continue
        const image = await new Promise<PdfImage | null>((resolve) => {
          try {
            page.objs.get(name, (value: PdfImage | null) => resolve(value))
          } catch {
            resolve(null)
          }
        })
        if (!image?.data || !image.width || !image.height) continue
        if (!best || image.width * image.height > best.width * best.height) best = image
      }
      if (!best) return null

      const channels = CHANNELS[best.kind ?? 0] ?? (best.data.length / (best.width * best.height))
      if (channels !== 1 && channels !== 3 && channels !== 4) return null
      return await sharp(Buffer.from(best.data), { raw: { width: best.width, height: best.height, channels } })
        .png({ compressionLevel: 9 })
        .toBuffer()
    } catch (cause) {
      this.logger.warn(`page ${number} artwork: ${cause instanceof Error ? cause.message : String(cause)}`)
      return null
    }
  }
}

/** Only what this file touches; pdf.js ships its own far larger types. */
interface PdfPage {
  getViewport(options: { scale: number }): { width: number; height: number }
  render(options: unknown): { promise: Promise<void> }
  getOperatorList(): Promise<{ fnArray: number[]; argsArray: unknown[][] }>
  objs: { get(name: string, callback: (value: PdfImage | null) => void): void }
  cleanup(): void
}

interface PdfImage {
  readonly width: number
  readonly height: number
  /** pdf.js `ImageKind`; absent on some shapes, in which case the channel count is inferred. */
  readonly kind?: number
  readonly data: Uint8Array
}
