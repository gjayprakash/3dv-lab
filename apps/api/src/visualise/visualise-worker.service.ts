import { Inject, Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Interval } from '@nestjs/schedule'
import { Prisma } from '@prisma/client'
import sharp, { type OutputInfo } from 'sharp'
import type { AreaKind, DesignBrief, EventFunction, LookCheck } from '@venue/shared'
import { VISUALISATION_IN_PROGRESS, presetById } from '@venue/shared'
import { PrismaService } from '../prisma/prisma.service'
import { StorageService } from '../storage/storage.service'
import { MeshService } from '../mesh/mesh.service'
import { BriefWriter, MAX_BOARD_OBJECTS, validateBrief, type BoardObject } from './brief'
import { IMAGE_RENDERER } from './image-renderer.provider'
import { CLEAN_NEGATIVE, CLEAN_PROMPT, DEFAULT_NEGATIVE, RENDER_MODES, renderPrompt, type ImageRenderer, type RenderMode, type RenderReference, type RenderedImage } from './renderer'
import { MAX_REFERENCES, contactSheet } from './render-images'
import { LookJudge, readLookCheck } from './still-check'
import { presetBoard } from './theme'

/** Often enough that a user watching the stages sees them move; rare enough to be free when idle. */
const TICK_MS = 3000
/**
 * Silence that means nobody is working on a run any more.
 *
 * The heartbeat moves as a stage ends, and a render of four images on a busy
 * GPU is a few minutes. Anything quiet for this long lost its process to a
 * restart, a deploy or a crash.
 */
const STALE_AFTER_MS = 12 * 60_000
/** The long edge an output is stored at; the models return about this anyway. */
const OUTPUT_EDGE = 2048
/**
 * How the render prompt is built. `direct` — the short shape the founder got
 * his result from — is what reproduced it through the gateway on the first
 * real board: the pictures do the work, the words say only what must not
 * move and what the light is.
 */
const DEFAULT_RENDER_MODE: RenderMode = 'direct'

interface Claimed {
  readonly id: string
  readonly ownerId: string
}

/** What the render model is shown beside the venue, and what the judge is shown afterwards. */
interface Kit {
  readonly references: readonly RenderReference[]
  readonly pieces: readonly { readonly label: string; readonly image: Buffer | null }[]
}

/** How many of a board's pages go on the sheet the models are shown; past six they stop being readable. */
const SHEET_PAGES = 6

interface Size {
  readonly width: number
  readonly height: number
}

type RunRow = Prisma.VisualisationGetPayload<{ include: { canvas: true; moodBoard: { include: { scans: { include: { objects: true } } } } } }>

/**
 * The visualiser: two model calls, one row, in the background.
 *
 * A polling worker rather than a queue for the same reasons as the scanner:
 * there is no Redis here and a run is measured in tens of seconds. Work is
 * claimed with `FOR UPDATE SKIP LOCKED`, so two instances never dress the
 * same photo and neither waits on the other, and the claim only happens when
 * this process has a slot free.
 *
 * The brief and the render are separate stages on purpose. A row that already
 * carries a brief — a regenerate, or a render that failed after a good brief
 * — skips straight to rendering and does not pay the stylist again.
 *
 * Every look then goes through the gate: frame, edges, and a vision model
 * asked whether it is still the venue, lit as decided, with the board's
 * pieces in it. A look that drifts is rendered once more, stricter, and the
 * better attempt is kept; whatever the verdict, it is stored on the look and
 * shown, never hidden.
 *
 * Cleaning a canvas is the same worker's other job: one image through the
 * renderer with the fixed stripping instruction, claimed the same way and
 * sharing the same slots, because it is the same GPU minute either way.
 */
@Injectable()
export class VisualiseWorkerService {
  private readonly logger = new Logger(VisualiseWorkerService.name)
  /** Renders in flight in this process; capped because each one is slow and paid for. */
  private inFlight = 0
  private readonly concurrency: number
  readonly mode: RenderMode
  private sweeping = false

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly mesh: MeshService,
    private readonly briefs: BriefWriter,
    private readonly judge: LookJudge,
    @Inject(IMAGE_RENDERER) private readonly renderer: ImageRenderer,
    config: ConfigService,
  ) {
    const configured = Number(config.get<string>('VISUALISE_CONCURRENCY'))
    this.concurrency = Number.isInteger(configured) && configured > 0 ? configured : 1
    const mode = config.get<string>('VISUALISE_RENDER_MODE')?.trim().toLowerCase()
    this.mode = RENDER_MODES.find((entry) => entry === mode) ?? DEFAULT_RENDER_MODE
  }

  @Interval(TICK_MS)
  async tick(): Promise<void> {
    if (this.sweeping) return
    this.sweeping = true
    try {
      await this.releaseAbandoned()
      while (this.inFlight < this.concurrency) {
        const claimed = await this.claim()
        if (claimed) {
          this.inFlight += 1
          // Not awaited: the tick returns and the render runs on its own, so a
          // second slot can be claimed on the next tick.
          void this.run(claimed).finally(() => {
            this.inFlight -= 1
          })
          continue
        }
        // Runs first, then cleaning: a look someone is watching for outranks a base someone will need later.
        const canvas = await this.claimClean()
        if (!canvas) break
        this.inFlight += 1
        void this.runClean(canvas).finally(() => {
          this.inFlight -= 1
        })
      }
    } catch (cause) {
      this.logger.error(`tick: ${message(cause)}`)
    } finally {
      this.sweeping = false
    }
  }

  /** The oldest run nobody is working on, marked as ours in the same statement. */
  private async claim(): Promise<Claimed | null> {
    const rows = await this.prisma.$queryRaw<Claimed[]>`
      UPDATE "visualisations"
      SET "status" = 'briefing', "updatedAt" = NOW()
      WHERE "id" = (
        SELECT "id" FROM "visualisations"
        WHERE "status" = 'pending' AND "archivedAt" IS NULL
        ORDER BY "createdAt"
        FOR UPDATE SKIP LOCKED
        LIMIT 1
      )
      RETURNING "id", "ownerId"`
    return rows[0] ?? null
  }

  /** The oldest canvas waiting to be cleaned, marked as ours in the same statement. */
  private async claimClean(): Promise<Claimed | null> {
    const rows = await this.prisma.$queryRaw<Claimed[]>`
      UPDATE "visualise_canvases"
      SET "cleanStatus" = 'running', "updatedAt" = NOW()
      WHERE "id" = (
        SELECT "id" FROM "visualise_canvases"
        WHERE "cleanStatus" = 'pending' AND "archivedAt" IS NULL
        ORDER BY "updatedAt"
        FOR UPDATE SKIP LOCKED
        LIMIT 1
      )
      RETURNING "id", "ownerId"`
    return rows[0] ?? null
  }

  /**
   * Ends runs whose process died mid-flight.
   *
   * Failed rather than requeued: a render costs money and spending it again is
   * the user's decision, not a timer's. The brief, if it got that far, is
   * still on the row, so their retry is a regenerate and pays for the render
   * alone.
   */
  private async releaseAbandoned(): Promise<void> {
    const dead = await this.prisma.visualisation.updateMany({
      where: { status: { in: [...VISUALISATION_IN_PROGRESS].filter((s) => s !== 'pending') as never }, updatedAt: { lt: new Date(Date.now() - STALE_AFTER_MS) } },
      data: { status: 'failed', error: 'The run stopped before it finished. Try again.', completedAt: new Date(), retryOutputId: null },
    })
    if (dead.count > 0) this.logger.warn(`released ${dead.count} abandoned visualisation${dead.count === 1 ? '' : 's'}`)
    const deadCleans = await this.prisma.visualiseCanvas.updateMany({
      where: { cleanStatus: 'running', updatedAt: { lt: new Date(Date.now() - STALE_AFTER_MS) } },
      data: { cleanStatus: 'failed', cleanError: 'The cleaning stopped before it finished. Try again.' },
    })
    if (deadCleans.count > 0) this.logger.warn(`released ${deadCleans.count} abandoned clean${deadCleans.count === 1 ? '' : 's'}`)
  }

  /**
   * The bare room: the venue photo through the renderer with the stripping
   * instruction, kept as a second image on the canvas. On success it becomes
   * the base renders start from — that is what cleaning was for — and the
   * original stays one toggle away. The venue alone, in its own shape: the
   * same renderer as a look, with nothing beside the photo.
   */
  private async runClean(claimed: Claimed): Promise<void> {
    const canvas = await this.prisma.visualiseCanvas.findUnique({ where: { id: claimed.id } })
    if (!canvas) return
    const ctx = { userId: canvas.ownerId, feature: 'visualise' as const, purpose: 'clean' }
    const eventIds: string[] = []
    try {
      if (!this.renderer.configured) throw new Error(`Rendering is not configured on this server (${this.renderer.reason}).`)
      const venue = await this.fetch(canvas.venueUrl)
      const aspect = await this.sizeOf(venue, canvas)
      const request = { model: this.renderer.model, prompt: CLEAN_PROMPT, negative: CLEAN_NEGATIVE, count: 1, venue: canvas.venueUrl }
      const { result, eventId } = await this.mesh.meterImages(ctx, this.renderer.model, request, async () => {
        const rendered = await this.renderer.render({ venue, references: [], prompt: CLEAN_PROMPT, negative: CLEAN_NEGATIVE, count: 1, aspect })
        return { result: rendered, images: rendered.images.length, costUsd: rendered.costUsd }
      })
      if (eventId) eventIds.push(eventId)
      const image = result.images[0]
      if (!image) throw new Error('The image model returned no picture.')
      const { data } = await this.shape(image.buffer)
      const stored = await this.storage.store('visualise', canvas.ownerId, data, 'image/jpeg', 'jpg')
      await this.prisma.visualiseCanvas.update({
        where: { id: canvas.id },
        data: { cleanedUrl: stored.url, cleanedKey: stored.key, cleanStatus: 'ready', cleanError: null, baseImage: 'cleaned', cleanCostUsd: await this.spend(eventIds) },
      })
      this.logger.log(`canvas ${canvas.id}: cleaned via ${result.provider}/${result.model}`)
    } catch (cause) {
      this.logger.warn(`clean ${canvas.id}: ${message(cause)}`)
      await this.prisma.visualiseCanvas.update({
        where: { id: canvas.id },
        data: { cleanStatus: 'failed', cleanError: message(cause), cleanCostUsd: await this.spend(eventIds) },
      })
    }
  }

  private async run(claimed: Claimed): Promise<void> {
    const row = await this.prisma.visualisation.findUnique({
      where: { id: claimed.id },
      include: { canvas: true, moodBoard: { include: { scans: { orderBy: { createdAt: 'desc' }, take: 1, include: { objects: true } } } } },
    })
    if (!row) return
    // The photo lives on the canvas — the cleaned one once the user has made
    // it the base — and a preset is a board the house wrote.
    const venueUrl = row.canvas.baseImage === 'cleaned' && row.canvas.cleanedUrl ? row.canvas.cleanedUrl : row.canvas.venueUrl
    const preset = row.presetId ? presetById(row.presetId) : null
    const eventIds: string[] = []
    const ctx = { userId: row.ownerId, feature: 'visualise' as const }

    // ---- Stage 1: the brief, unless the row already carries one ----
    let brief = readBrief(row.brief)
    if (!brief) {
      try {
        const venue = await this.fetch(venueUrl)
        const reference = row.referenceUrl ? await this.fetch(row.referenceUrl) : null
        const board = row.moodBoard
        const sheet = board ? (await this.boardSheet(row))?.image ?? null : null
        const objects: BoardObject[] = (board?.scans[0]?.objects ?? [])
          .slice()
          .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'item' ? -1 : 1))
          .slice(0, MAX_BOARD_OBJECTS)
          .map((object) => ({ id: object.id, label: object.label, category: object.category, kind: object.kind as 'item' | 'scene', colors: object.colors, note: object.note }))
        const outcome = await this.briefs.write(ctx, {
          venue,
          reference,
          board: board
            ? {
                name: board.name,
                // The board's pages, not its cover: a board's first page is often a title card.
                previewUrl: sheet ? `data:image/jpeg;base64,${sheet.toString('base64')}` : this.storage.owns(board.previewUrl) ? board.previewUrl : null,
                // The board's theme, re-read from its scanned pages by the scanner; the stylist
                // also sees the pages, so a palette a title card left behind does not lead it.
                palette: paletteOf(board.swatches),
                objects,
              }
            : preset
              ? presetBoard(preset)
              : null,
          eventFunction: row.eventFunction as EventFunction,
          areaKind: row.areaKind as AreaKind,
          notes: row.notes,
          concept: null,
        })
        brief = outcome.brief
        for (const id of outcome.eventIds) if (id) eventIds.push(id)
        await this.prisma.visualisation.update({
          where: { id: row.id },
          data: { brief: brief as unknown as Prisma.InputJsonValue, status: 'rendering', updatedAt: new Date() },
        })
      } catch (cause) {
        this.logger.warn(`brief ${row.id}: ${message(cause)}`)
        await this.finish(row.id, 'failed', message(cause), eventIds)
        return
      }
    } else {
      await this.prisma.visualisation.update({ where: { id: row.id }, data: { status: 'rendering', updatedAt: new Date() } })
    }

    // ---- Stage 2: the render, and the gate on every look ----
    if (!this.renderer.configured) {
      await this.finish(row.id, 'failed', `Rendering is not configured on this server (${this.renderer.reason}).`, eventIds)
      return
    }
    if (row.retryOutputId) {
      await this.redo(row, brief, venueUrl, eventIds)
      return
    }
    try {
      const venue = await this.fetch(venueUrl)
      const aspect = await this.sizeOf(venue, row.canvas)
      const kit = await this.kit(row, brief)
      const images = await this.paint(ctx, row, brief, venue, aspect, kit, { count: row.requested, strict: false, attemptNo: 1 }, eventIds)
      for (const image of images) {
        const first = await this.gate(ctx, brief, venue, kit, image.buffer, eventIds)
        let best = { image, check: first }
        let attempts = 1
        if (first.verdict === 'drift' || first.verdict === 'fail') {
          // One more, stricter, on a new seed. The price of this second
          // attempt was in the estimate's ceiling before anything was spent.
          this.logger.log(`visualisation ${row.id}: a look ${first.verdict}ed (${first.notes.slice(0, 2).join('; ') || 'no notes'}); rendering it once more, stricter`)
          try {
            const [again] = await this.paint(ctx, row, brief, venue, aspect, kit, { count: 1, strict: true, attemptNo: 2, seed: newSeed() }, eventIds)
            attempts = 2
            if (again) {
              const second = await this.gate(ctx, brief, venue, kit, again.buffer, eventIds)
              if (better(second, first)) best = { image: again, check: second }
            }
          } catch (cause) {
            // The retry could not be made: the first attempt, verdict and all, is what there is.
            this.logger.warn(`retry ${row.id}: ${message(cause)}`)
          }
        }
        await this.keep(row, best.image, best.check, attempts)
      }
      await this.finish(row.id, 'ready', null, eventIds)
      this.logger.log(`visualisation ${row.id}: ${images.length} look(s) via ${this.renderer.name}/${this.renderer.model}, ${this.mode}`)
    } catch (cause) {
      // The brief survives on the row: a regenerate renders again without paying the stylist.
      this.logger.warn(`render ${row.id}: ${message(cause)}`)
      await this.finish(row.id, 'failed', message(cause), eventIds)
    }
  }

  /**
   * "Try again" on one look: that output alone, rendered once more, stricter,
   * and replaced only if the new attempt judged better. The rest of the run
   * is untouched, and the run's bill grows by exactly this attempt.
   */
  private async redo(row: RunRow, brief: DesignBrief, venueUrl: string, eventIds: string[]): Promise<void> {
    const ctx = { userId: row.ownerId, feature: 'visualise' as const }
    const output = row.retryOutputId ? await this.prisma.visualisationOutput.findUnique({ where: { id: row.retryOutputId } }) : null
    try {
      if (!output || output.visualisationId !== row.id) throw new Error('The look to try again is no longer on this run.')
      const venue = await this.fetch(venueUrl)
      const aspect = await this.sizeOf(venue, row.canvas)
      const kit = await this.kit(row, brief)
      const previous = readLookCheck(output.check)
      const [again] = await this.paint(ctx, row, brief, venue, aspect, kit, { count: 1, strict: true, attemptNo: output.attempt + 1, seed: newSeed() }, eventIds)
      if (!again) throw new Error('The image model returned no picture.')
      const check = await this.gate(ctx, brief, venue, kit, again.buffer, eventIds)
      if (previous === null || better(check, previous)) {
        const { data, info } = await this.shape(again.buffer)
        const stored = await this.storage.store('visualise', row.ownerId, data, 'image/jpeg', 'jpg')
        await this.prisma.visualisationOutput.update({
          where: { id: output.id },
          data: { url: stored.url, key: stored.key, seed: again.seed, width: info.width, height: info.height, check: check as unknown as Prisma.InputJsonValue, attempt: output.attempt + 1 },
        })
        if (output.key !== stored.key) await this.storage.remove(output.key)
        this.logger.log(`visualisation ${row.id}: look ${output.id} replaced on attempt ${output.attempt + 1} (${check.verdict})`)
      } else {
        // Worse or no better: the look stays, and only the attempt count says it was tried.
        await this.prisma.visualisationOutput.update({ where: { id: output.id }, data: { attempt: output.attempt + 1 } })
        this.logger.log(`visualisation ${row.id}: look ${output.id} kept; attempt ${output.attempt + 1} was ${check.verdict}`)
      }
      await this.prisma.visualisation.update({
        where: { id: row.id },
        data: { status: 'ready', error: null, retryOutputId: null, completedAt: new Date(), costUsd: { increment: await this.spend(eventIds) } },
      })
    } catch (cause) {
      this.logger.warn(`redo ${row.id}: ${message(cause)}`)
      // The run keeps its looks; only the retry failed, and the row says so.
      await this.prisma.visualisation.update({
        where: { id: row.id },
        data: { status: 'ready', error: `Trying that look again did not work: ${message(cause)}`, retryOutputId: null, completedAt: new Date(), costUsd: { increment: await this.spend(eventIds) } },
      })
    }
  }

  /**
   * The pictures the render model is shown beside the venue, and what the
   * judge is shown afterwards.
   *
   * The board's own cut-outs for every piece the brief promised, each its
   * own picture, come first in the budget: they are what the render is
   * judged on. The board's scene pages take the slots that remain — each its
   * own picture when they all fit, since a page at full size beats the same
   * page as a tile, and one sheet of them when they would not. The pages are
   * still named first in the prompt, as the style. A look from a reference
   * photo gets that photo as its one style picture instead; never both, two
   * styles get averaged. Twelve pictures at most, never a piece dropped.
   * Only files this server stored are ever sent: another account's board is
   * not this account's to show a model.
   */
  private async kit(row: RunRow, brief: DesignBrief): Promise<Kit> {
    const board = row.moodBoard
    // The pieces first: every one the stylist promised is a picture the render must see.
    const objects = board?.scans[0]?.objects ?? []
    const pieces: { label: string; image: Buffer | null }[] = []
    const promised: RenderReference[] = []
    for (const entry of brief.mustShow) {
      const object = objects.find((candidate) => candidate.id === entry.objectId)
      const label = entry.label || object?.label || ''
      if (!label) continue
      const image = object && this.storage.owns(object.imageUrl) ? await this.fetch(object.imageUrl).catch(() => null) : null
      pieces.push({ label, image })
      if (image) promised.push({ role: 'object', name: label, image })
    }
    // Then the board in whatever slots are left: its pages one by one when they fit — a page at
    // full size beats the same page as a tile — and as one sheet of them when they would not.
    const style: RenderReference[] = []
    if (board) {
      const pages = await this.boardPages(row)
      if (pages.length > 0 && pages.length <= MAX_REFERENCES - promised.length) {
        for (const page of pages) style.push({ role: 'style', name: `the mood board page “${page.label}”`, image: page.image })
      } else {
        const sheet = pages.length > 0 ? { image: await contactSheet(pages.map((page) => page.image)), shows: labelsOf(pages) } : await this.boardSheet(row)
        if (sheet) style.push({ role: 'style', name: 'the mood board', image: sheet.image, shows: sheet.shows })
      }
    } else if (row.referenceUrl && this.storage.owns(row.referenceUrl)) {
      style.push({ role: 'style', name: 'the reference photo', image: await this.fetch(row.referenceUrl) })
    }
    return { references: [...style, ...promised], pieces }
  }

  /**
   * The board's scene pages — the pages that show a whole dressed setting,
   * as the scanner read them — with their labels, oldest page first, up to
   * six. Only files this server stored.
   */
  private async boardPages(row: RunRow): Promise<{ readonly label: string; readonly image: Buffer }[]> {
    const scenes = (row.moodBoard?.scans[0]?.objects ?? [])
      .filter((object) => object.kind === 'scene' && this.storage.owns(object.imageUrl))
      .sort((a, b) => a.page - b.page)
      .slice(0, SHEET_PAGES)
    const pages = await Promise.all(scenes.map(async (scene) => ({ label: scene.label.split('/')[0]!.trim() || scene.label, image: await this.fetch(scene.imageUrl).catch(() => null) })))
    return pages.filter((page): page is { label: string; image: Buffer } => page.image !== null)
  }

  /**
   * The board as one picture, for the stylist: its scene pages laid out side
   * by side. When the scanner found no such page, the stored page 1, which
   * is what the models were shown before and is sometimes only a title card.
   * Null when nothing owned is there to show.
   */
  private async boardSheet(row: RunRow): Promise<{ readonly image: Buffer; readonly shows: readonly string[] } | null> {
    const board = row.moodBoard
    if (!board) return null
    const pages = await this.boardPages(row)
    if (pages.length > 0) return { image: await contactSheet(pages.map((page) => page.image)), shows: labelsOf(pages) }
    return this.storage.owns(board.previewUrl) ? { image: await this.fetch(board.previewUrl), shows: [] } : null
  }

  /** One metered render call: the prompt for this mode and attempt, the venue as the picture edited, the kit's pictures beside it. */
  private async paint(
    ctx: { readonly userId: string; readonly feature: 'visualise' },
    row: RunRow,
    brief: DesignBrief,
    venue: Buffer,
    aspect: Size,
    kit: Kit,
    attempt: { readonly count: number; readonly strict: boolean; readonly attemptNo: number; readonly seed?: number },
    eventIds: string[],
  ): Promise<readonly RenderedImage[]> {
    const prompt = renderPrompt({ brief, references: kit.references, mode: this.mode, notes: row.notes, strict: attempt.strict })
    const negative = brief.negativePrompt ? `${DEFAULT_NEGATIVE}, ${brief.negativePrompt}` : DEFAULT_NEGATIVE
    const request = { model: this.renderer.model, mode: this.mode, prompt, negative, count: attempt.count, references: kit.references.map((reference) => `${reference.role}: ${reference.name}`), aspect, strict: attempt.strict }
    const { result, eventId } = await this.mesh.meterImages(
      { ...ctx, purpose: 'render', attemptNo: attempt.attemptNo, isRetry: attempt.attemptNo > 1 },
      this.renderer.model,
      request,
      async () => {
        const rendered = await this.renderer.render({ venue, references: kit.references, prompt, negative, count: attempt.count, aspect, ...(attempt.seed === undefined ? {} : { seed: attempt.seed }) })
        return { result: rendered, images: rendered.images.length, costUsd: rendered.costUsd }
      },
    )
    if (eventId) eventIds.push(eventId)
    return result.images
  }

  /** The gate on one look; never throws, and its call is on the run's bill. */
  private async gate(ctx: { readonly userId: string; readonly feature: 'visualise' }, brief: DesignBrief, venue: Buffer, kit: Kit, output: Buffer, eventIds: string[]): Promise<LookCheck> {
    const { check, eventId } = await this.judge.check(ctx, {
      venue,
      output,
      keep: brief.venueRead.keep,
      timeOfDay: brief.lighting.timeOfDay,
      photographLighting: brief.venueRead.lighting,
      mustShow: kit.pieces,
    })
    if (eventId) eventIds.push(eventId)
    return check
  }

  /** Stores one look with its verdict. Heartbeat per image: four renders stored one by one is progress a watcher can see. */
  private async keep(row: RunRow, image: RenderedImage, check: LookCheck, attempt: number): Promise<void> {
    const { data, info } = await this.shape(image.buffer)
    const stored = await this.storage.store('visualise', row.ownerId, data, 'image/jpeg', 'jpg')
    await this.prisma.visualisationOutput.create({
      data: { visualisationId: row.id, url: stored.url, key: stored.key, seed: image.seed, width: info.width, height: info.height, check: check as unknown as Prisma.InputJsonValue, attempt },
    })
    await this.prisma.visualisation.update({ where: { id: row.id }, data: { updatedAt: new Date() } })
  }

  private async shape(buffer: Buffer): Promise<{ data: Buffer; info: OutputInfo }> {
    return sharp(buffer)
      .resize({ width: OUTPUT_EDGE, height: OUTPUT_EDGE, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 90, mozjpeg: true })
      .toBuffer({ resolveWithObject: true })
  }

  /** The photo's own pixel size, read from its bytes; the canvas's stored size when the bytes will not say. */
  private async sizeOf(venue: Buffer, canvas: { readonly venueWidth: number; readonly venueHeight: number }): Promise<Size> {
    const meta = await sharp(venue).metadata().catch(() => ({ width: undefined, height: undefined }))
    return meta.width && meta.height ? { width: meta.width, height: meta.height } : { width: canvas.venueWidth, height: canvas.venueHeight }
  }

  private async fetch(url: string): Promise<Buffer> {
    if (!this.storage.owns(url)) throw new Error('A visualisation may only read files this server stored.')
    const response = await fetch(url, { signal: AbortSignal.timeout(30_000) })
    if (!response.ok) throw new Error(`The stored photo could not be read (${response.status}).`)
    return Buffer.from(await response.arrayBuffer())
  }

  private async finish(id: string, status: 'ready' | 'failed', error: string | null, eventIds: readonly string[]): Promise<void> {
    await this.prisma.visualisation.update({
      where: { id },
      data: { status, error, completedAt: new Date(), retryOutputId: null, costUsd: await this.spend(eventIds) },
    })
  }

  /**
   * What the run cost, at the best figure each call has, read back from the
   * usage rows rather than summed as we go: a cost is an estimate until Mesh
   * confirms it, and the rows are where that correction lands.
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
      this.logger.warn(`cost of ${eventIds.length} call(s) could not be read: ${message(cause)}`)
      return new Prisma.Decimal(0)
    }
  }
}

/** The better of two verdicts: pass over drift over unchecked over fail, then the one that kept more of the room's edges. */
export function better(a: LookCheck, b: LookCheck): boolean {
  const rank = (check: LookCheck): number => (check.verdict === 'pass' ? 3 : check.verdict === 'drift' ? 2 : check.verdict === 'unchecked' ? 1 : 0)
  if (rank(a) !== rank(b)) return rank(a) > rank(b)
  return (a.edgeAgreement ?? 0) > (b.edgeAgreement ?? 0)
}

function newSeed(): number {
  return Math.floor(Math.random() * 2_000_000_000)
}

/** The brief column, checked rather than trusted; null when absent or malformed. */
export function readBrief(value: unknown): DesignBrief | null {
  if (value === null || value === undefined) return null
  try {
    return validateBrief(value, { indoor: false })
  } catch {
    return null
  }
}

/** The board's `Swatch[]` column as a list of hexes. */
export function paletteOf(swatches: unknown): string[] {
  if (!Array.isArray(swatches)) return []
  const out: string[] = []
  for (const entry of swatches) {
    const hex = typeof entry === 'object' && entry !== null && typeof (entry as { hex?: unknown }).hex === 'string' ? (entry as { hex: string }).hex : null
    if (hex && /^#[0-9a-f]{6}$/i.test(hex)) out.push(hex.toLowerCase())
  }
  return out
}

function message(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

/** What a sheet of pages shows, in the board's own words, each label once. */
function labelsOf(pages: readonly { readonly label: string }[]): string[] {
  return pages.map((page) => page.label).filter((label, index, all) => all.indexOf(label) === index)
}
