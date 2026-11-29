import { Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Interval } from '@nestjs/schedule'
import { Prisma } from '@prisma/client'
import sharp from 'sharp'
import type { DetectedPage } from '@venue/shared'
import { SCAN_IN_PROGRESS, paletteFromPixels, type PixelSource } from '@venue/shared'
import { PrismaService } from '../../prisma/prisma.service'
import { StorageService } from '../../storage/storage.service'
import { PageRenderer, type RenderedPage } from './page-renderer'
import { ScanDetector } from './scan-detector'
import { dedupeKey, pagesToScan } from './scan-detection'
import { COLLAGE_MIN_TILES, findTiles, type TileBox } from './tile-finder'

/** Often enough that a user watching a spinner sees it move; rare enough to be free when idle. */
const TICK_MS = 3000
/** The long edge a stored picture is held at: sharp enough to judge a piece by, small enough to grid. */
const IMAGE_EDGE = 1400
/** The width a page is examined at when looking for tiles. Enough to separate them; cheap to walk. */
const TILE_SCAN_WIDTH = 1400
/**
 * The most tiles one page is allowed to cost.
 *
 * Each is a call. A sheet of twenty is a real board and worth paying for; two
 * hundred means the page defeated the geometry, and the bill should not follow
 * it there.
 */
const MAX_TILES_PER_PAGE = 20
/**
 * Silence that means nobody is working on a pass any more.
 *
 * Generous, because the heartbeat only moves as a page finishes and a page
 * with many objects to matte takes minutes. Anything quiet for this long lost
 * its process to a restart, a deploy or a crash.
 */
/** How many of the board's pages the theme is read from; past six the palette does not change. */
const THEME_PAGES = 6
/** Pages are sampled at this size for the palette: colour, not detail. */
const THEME_SAMPLE_EDGE = 256
const STALE_AFTER_MS = 10 * 60_000

interface ClaimedScan {
  readonly id: string
  readonly moodBoardId: string
  readonly ownerId: string
}

/**
 * The scanner: one pass over a board's pages, turning what it sees into cut-out
 * candidates.
 *
 * A polling worker rather than a queue because there is no Redis here and a
 * scan is measured in tens of seconds, not milliseconds. Work is claimed with
 * `FOR UPDATE SKIP LOCKED`, so two instances of the API never scan the same
 * board and neither waits on the other.
 *
 * Nothing in a scan is all-or-nothing. A page that will not render, a model
 * that refuses, a matte that fails — each costs its own object and the pass
 * carries on. `failed` is reserved for a pass that produced nothing at all,
 * because a board with nine of ten objects is a success a user can work with.
 */
@Injectable()
export class MoodBoardScanService {
  private readonly logger = new Logger(MoodBoardScanService.name)
  /** A ceiling on pages when the deployment sets one; null scans the whole document. */
  private readonly maxPages: number | null
  /** One pass at a time in this process: rendering and matting are both hungry. */
  private busy = false

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly renderer: PageRenderer,
    private readonly detector: ScanDetector,
    config: ConfigService,
  ) {
    const configured = Number(config.get<string>('SCAN_MAX_PAGES'))
    this.maxPages = Number.isInteger(configured) && configured > 0 ? configured : null
  }

  /** How many pages a board of this length will actually be scanned at. */
  pageTarget(pageCount: number): number {
    return pagesToScan(pageCount, this.maxPages)
  }

  @Interval(TICK_MS)
  async tick(): Promise<void> {
    if (this.busy) return
    this.busy = true
    try {
      await this.releaseAbandoned()
      const scan = await this.claim()
      if (scan) await this.run(scan)
    } catch (cause) {
      this.logger.error(`tick: ${cause instanceof Error ? cause.message : String(cause)}`)
    } finally {
      this.busy = false
    }
  }

  /**
   * The oldest pass nobody is working on, marked as ours in the same statement.
   *
   * `SKIP LOCKED` is what makes this safe to run in more than one process:
   * a row another instance has claimed is invisible here rather than a wait.
   */
  private async claim(): Promise<ClaimedScan | null> {
    const rows = await this.prisma.$queryRaw<ClaimedScan[]>`
      UPDATE "mood_board_scans"
      SET "status" = 'rendering', "updatedAt" = NOW()
      WHERE "id" = (
        SELECT "id" FROM "mood_board_scans"
        WHERE "status" = 'pending'
        ORDER BY "createdAt"
        FOR UPDATE SKIP LOCKED
        LIMIT 1
      )
      RETURNING "id", "moodBoardId", "ownerId"`
    return rows[0] ?? null
  }

  /**
   * Releases passes whose process died mid-flight.
   *
   * A claim lives only as long as the process holding it, and `start` refuses
   * a board that is already being scanned — so one interrupted row blocks that
   * board for good. Ended rather than requeued on purpose: a rescan costs
   * model calls, and spending those is the user's decision, not a timer's.
   */
  private async releaseAbandoned(): Promise<void> {
    const quiet = { status: { in: [...SCAN_IN_PROGRESS] }, updatedAt: { lt: new Date(Date.now() - STALE_AFTER_MS) } }
    // Ended the same way a pass that finishes on its own is: whatever it got
    // as far as cutting out is worth keeping, and only a pass that produced
    // nothing at all is a failure.
    const kept = await this.prisma.moodBoardScan.updateMany({
      where: { ...quiet, objectCount: { gt: 0 } },
      data: { status: 'ready', completedAt: new Date() },
    })
    const empty = await this.prisma.moodBoardScan.updateMany({
      where: { ...quiet, objectCount: 0 },
      data: { status: 'failed', error: 'The scan stopped before it finished. Try scanning again.', completedAt: new Date() },
    })
    const count = kept.count + empty.count
    if (count > 0) this.logger.warn(`released ${count} abandoned scan${count === 1 ? '' : 's'} (${kept.count} with objects)`)
  }

  private async run(scan: ClaimedScan): Promise<void> {
    const board = await this.prisma.moodBoard.findUnique({
      where: { id: scan.moodBoardId },
      select: { fileUrl: true, pageCount: true, name: true },
    })
    if (!board?.fileUrl) {
      // Boards uploaded before the PDF was archived have nothing to scan, and
      // never will; saying so is better than an empty grid.
      await this.finish(scan.id, 'failed', 0, 'This board has no stored PDF, so its pages cannot be read.')
      return
    }

    let pdf: Buffer
    try {
      pdf = await this.fetchPdf(board.fileUrl)
    } catch (cause) {
      await this.finish(scan.id, 'failed', 0, `The board's PDF could not be read: ${message(cause)}`)
      return
    }

    const eventIds: string[] = []
    /** Pieces already kept on this pass, by their loose name. */
    const seen = new Set<string>()
    let objectCount = 0
    let pagesScanned = 0
    let pageFailures = 0

    try {
      await this.prisma.moodBoardScan.update({ where: { id: scan.id }, data: { status: 'detecting' } })
      await this.renderer.render(pdf, this.pageTarget(board.pageCount), async (page) => {
        try {
          const found = await this.detector.detect(scan.ownerId, page.page, page.png)
          if (found.eventId) eventIds.push(found.eventId)
          if (found.piece) {
            // A board names the same piece on the page that specifies it and
            // again on every page it appears in. The first page to name it wins.
            const key = dedupeKey(found.piece.label)
            if (!seen.has(key)) {
              seen.add(key)
              if (await this.keep(scan, page, found.piece, page.artwork ?? page.png)) objectCount += 1
            }
          } else {
            // Not one piece. It may still be a sheet of them.
            objectCount += await this.harvest(scan, page, seen, eventIds)
          }
        } catch (cause) {
          pageFailures += 1
          this.logger.warn(`scan ${scan.id} page ${page.page}: ${message(cause)}`)
        }
        pagesScanned += 1
        // Written per page so a watching client sees the bar move rather than
        // jump from nothing to everything.
        await this.prisma.moodBoardScan.update({
          where: { id: scan.id },
          data: { pagesScanned, objectCount, status: 'detecting' },
        })
      })
    } catch (cause) {
      await this.finish(scan.id, 'failed', objectCount, `The board could not be scanned: ${message(cause)}`, eventIds)
      return
    }

    const note =
      objectCount === 0 && pageFailures > 0
        ? `Nothing could be read from ${pageFailures} of ${pagesScanned} pages.`
        : null
    // Nothing at all, and something went wrong doing it, is the only failure.
    const status = objectCount === 0 && pageFailures > 0 ? 'failed' : 'ready'
    await this.finish(scan.id, status, objectCount, note, eventIds)
    this.logger.log(`scan ${scan.id} (${board.name}): ${objectCount} piece(s) from ${pagesScanned} page(s)`)
    if (objectCount > 0) await this.retheme(scan)
  }

  /**
   * The board's palette, read from what the scan found rather than from
   * page 1.
   *
   * The browser measures page 1 at upload because that is all it has, and
   * page 1 is often a title card: a burgundy-and-gold board came out as
   * charcoal and ivory, and the stylist dressed the venue in charcoal. Once
   * the pages are scanned the palette is measured again from the pages that
   * show a whole dressed setting — or, on a board of single pieces, from the
   * pieces — and that is the theme the rail, the stylist and the studio see.
   */
  private async retheme(scan: ClaimedScan): Promise<void> {
    try {
      const objects = await this.prisma.moodBoardObject.findMany({ where: { scanId: scan.id }, orderBy: { page: 'asc' }, select: { kind: true, imageUrl: true } })
      const scenes = objects.filter((object) => object.kind === 'scene')
      const chosen = (scenes.length > 0 ? scenes : objects).slice(0, THEME_PAGES)
      const sources: PixelSource[] = []
      for (const object of chosen) {
        if (!this.storage.owns(object.imageUrl)) continue
        const response = await fetch(object.imageUrl, { signal: AbortSignal.timeout(30_000) })
        if (!response.ok) continue
        const { data, info } = await sharp(Buffer.from(await response.arrayBuffer()))
          .resize({ width: THEME_SAMPLE_EDGE, height: THEME_SAMPLE_EDGE, fit: 'inside', withoutEnlargement: true })
          .removeAlpha()
          .raw()
          .toBuffer({ resolveWithObject: true })
        if (info.channels === 3) sources.push({ data, channels: 3 })
      }
      const swatches = paletteFromPixels(sources)
      if (swatches.length === 0) return
      await this.prisma.moodBoard.update({ where: { id: scan.moodBoardId }, data: { swatches: swatches as unknown as Prisma.InputJsonValue } })
      this.logger.log(`scan ${scan.id}: theme read from ${sources.length} page(s): ${swatches.slice(0, 4).map((swatch) => swatch.hex).join(' ')}`)
    } catch (cause) {
      // A palette that could not be measured leaves the upload's in place; the scan itself is done.
      this.logger.warn(`scan ${scan.id}: theme not re-read: ${message(cause)}`)
    }
  }

  /**
   * One page's piece, stored. True when it was kept.
   *
   * The picture is the page's own artwork where the file carries one, the
   * rendered page otherwise, or one tile cut off a collage — never a crop of a
   * guessed box. Trimmed because a
   * spec sheet is a small drawing in a large white field, and the white is
   * dead space in a grid; a photograph has no uniform border, so trimming it
   * does nothing. No background removal: that belongs with 3D generation,
   * where a piece has been chosen and one clean cutout is worth paying for.
   */
  private async keep(scan: ClaimedScan, page: RenderedPage, piece: DetectedPage, source: Buffer): Promise<boolean> {
    try {
      const image = await this.picture(source)
      const stored = await this.storage.store('scans', scan.ownerId, image.png, 'image/png', 'png')

      await this.prisma.moodBoardObject.create({
        data: {
          scanId: scan.id,
          moodBoardId: scan.moodBoardId,
          ownerId: scan.ownerId,
          page: page.page,
          label: piece.label,
          category: piece.category,
          mount: piece.mount,
          confidence: piece.confidence,
          kind: piece.kind,
          note: piece.note,
          estimatedSize: [...piece.estimatedSize] as Prisma.InputJsonValue,
          colors: [...piece.colors],
          imageUrl: stored.url,
          imageKey: stored.key,
          width: image.width,
          height: image.height,
        },
      })
      return true
    } catch (cause) {
      // One page that would not store is one missing card, not a failed scan.
      this.logger.warn(`scan ${scan.id} page ${page.page} "${piece.label}": ${message(cause)}`)
      return false
    }
  }

  /**
   * A page that is not one piece, read as a sheet of them.
   *
   * Single-sheet boards exist: a hero shot, a palette, and a grid of captioned
   * tiles. The tiles are found in the pixels rather than asked for, so every
   * rectangle is exact; the model is only ever shown one tile and asked what it
   * is, which is the part it is reliable at. A page that yields too few tiles
   * was simply not a grid, and costs nothing.
   */
  private async harvest(scan: ClaimedScan, page: RenderedPage, seen: Set<string>, eventIds: string[]): Promise<number> {
    let tiles: TileBox[] = []
    let sheet: Buffer
    try {
      sheet = await sharp(page.png).resize({ width: TILE_SCAN_WIDTH, withoutEnlargement: true }).png().toBuffer()
      const raster = await sharp(sheet).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
      tiles = findTiles({ data: raster.data, width: raster.info.width, height: raster.info.height, channels: raster.info.channels })
    } catch (cause) {
      this.logger.warn(`scan ${scan.id} page ${page.page} tiles: ${message(cause)}`)
      return 0
    }
    if (tiles.length < COLLAGE_MIN_TILES) return 0

    // Largest first, so a cap falls on the thumbnails rather than the hero.
    const worth = [...tiles].sort((a, b) => b.w * b.h - a.w * a.h).slice(0, MAX_TILES_PER_PAGE)
    this.logger.log(`scan ${scan.id} page ${page.page}: a sheet of ${tiles.length} tiles, reading ${worth.length}`)

    let kept = 0
    for (const [index, tile] of worth.entries()) {
      try {
        const crop = await sharp(sheet).extract({ left: tile.x, top: tile.y, width: tile.w, height: tile.h }).png().toBuffer()
        const named = await this.detector.describeTile(scan.ownerId, page.page, index + 1, crop)
        if (named.eventId) eventIds.push(named.eventId)
        if (!named.piece) continue
        const key = dedupeKey(named.piece.label)
        if (seen.has(key)) continue
        seen.add(key)
        if (await this.keep(scan, page, named.piece, crop)) kept += 1
      } catch (cause) {
        // One tile that would not cut is one missing card, not a failed page.
        this.logger.warn(`scan ${scan.id} page ${page.page} tile ${index + 1}: ${message(cause)}`)
      }
    }
    return kept
  }

  /** Trimmed and bounded. A picture that is all one colour cannot be trimmed, and is kept whole. */
  private async picture(source: Buffer): Promise<{ png: Buffer; width: number; height: number }> {
    const bound = (trim: boolean) =>
      (trim ? sharp(source).trim({ threshold: 10 }) : sharp(source))
        .resize({ width: IMAGE_EDGE, height: IMAGE_EDGE, fit: 'inside', withoutEnlargement: true })
        .png({ compressionLevel: 9 })
        .toBuffer({ resolveWithObject: true })

    let out
    try {
      out = await bound(true)
    } catch {
      out = await bound(false)
    }
    return { png: out.data, width: out.info.width, height: out.info.height }
  }

  private async fetchPdf(url: string): Promise<Buffer> {
    if (!this.storage.owns(url)) throw new Error('the stored URL does not point at our own bucket')
    const response = await fetch(url)
    if (!response.ok) throw new Error(`the bucket answered ${response.status}`)
    return Buffer.from(await response.arrayBuffer())
  }

  private async finish(id: string, status: 'ready' | 'failed', objectCount: number, error: string | null, eventIds: readonly string[] = []): Promise<void> {
    await this.prisma.moodBoardScan.update({
      where: { id },
      data: { status, objectCount, error, completedAt: new Date(), costUsd: await this.spend(eventIds) },
    })
  }

  /**
   * What the pass cost, at the best figure each call has.
   *
   * Read back from the usage rows rather than summed as we go: a cost is an
   * estimate until Mesh confirms it, and the rows are where that correction
   * lands.
   *
   * Cast to `uuid[]` because the ids arrive as strings and the column is a
   * uuid: Postgres will not compare the two, and an uncast `IN` fails the
   * whole statement.
   */
  private async spend(eventIds: readonly string[]): Promise<Prisma.Decimal> {
    if (eventIds.length === 0) return new Prisma.Decimal(0)
    try {
      const rows = await this.prisma.$queryRaw<{ total: string }[]>`
        SELECT COALESCE(SUM(COALESCE("costUsd", "estimatedCostUsd", 0)), 0)::text AS total
        FROM "ai_usage_events"
        WHERE "id" = ANY(${[...eventIds]}::uuid[])`
      return new Prisma.Decimal(rows[0]?.total ?? 0)
    } catch (cause) {
      // What a pass cost is worth knowing; it is not worth a finished pass.
      // Thrown from here this would escape `finish`, and forty-four pages of
      // work would sit unfinished over a failed sum.
      this.logger.warn(`cost of ${eventIds.length} call(s) could not be read: ${message(cause)}`)
      return new Prisma.Decimal(0)
    }
  }
}

function message(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}
