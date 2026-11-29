import { BadGatewayException, BadRequestException, Inject, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Prisma, type Visualisation, type VisualisationOutput as OutputRow, type VisualiseCanvas } from '@prisma/client'
import type {
  AreaKind,
  BaseImage,
  CleanStatus,
  EventFunction,
  StyleSource,
  VisualisationDetail,
  VisualisationEstimate,
  VisualisationOutput,
  VisualisationStatus,
  VisualisationSummary,
  VisualiseCanvasDetail,
  VisualiseCanvasSummary,
  VisualiseFolderSummary,
} from '@venue/shared'
import { CLEAN_IN_PROGRESS, VISUALISE_COVER_MAX_PIXELS, VISUALISE_DEFAULT_AREA, VISUALISE_DEFAULT_FUNCTION, VISUALISE_DEFAULT_OUTPUTS } from '@venue/shared'
import { PrismaService } from '../prisma/prisma.service'
import { StorageService } from '../storage/storage.service'
import { MeshService } from '../mesh/mesh.service'
import { BriefWriter } from './brief'
import { IMAGE_RENDERER } from './image-renderer.provider'
import { prepareImage, type UploadedPart } from './intake'
import { nameForNewVenue, uniqueVenueName, venueNameFor } from './naming'
import type { ImageRenderer } from './renderer'
import { LookJudge, readLookCheck } from './still-check'
import { resolveTheme } from './theme'
import { readBrief } from './visualise-worker.service'
import type { CreateCanvasBodyDto, CreateFolderDto, CreateRunDto, RebriefVisualisationDto, UpdateCanvasDto, UpdateFolderDto } from './visualise.dto'

/**
 * A brief is a few hundred tokens of prompt around two images and a few
 * hundred of answer. Used for the estimate only; the row is priced from what
 * the call actually took.
 */
const BRIEF_PROMPT_TOKENS = 3500
const BRIEF_COMPLETION_TOKENS = 700
/** The judge reads two pictures and a few cut-outs and answers in a short JSON; used for the estimate only. */
const CHECK_PROMPT_TOKENS = 3000
const CHECK_COMPLETION_TOKENS = 250

type RunRow = Visualisation & { outputs: OutputRow[] }
type CanvasRow = VisualiseCanvas & { runs: RunRow[]; _count: { videos: number } }

/** Every run a canvas carries, newest first, with its looks — the cache the theme rail reads. */
const RUNS = {
  runs: { where: { archivedAt: null }, orderBy: { createdAt: 'desc' }, include: { outputs: { orderBy: { createdAt: 'asc' } } } },
  // Counted rather than loaded: the card shows how many films there are, not what they are.
  _count: { select: { videos: { where: { archivedAt: null } } } },
} satisfies Prisma.VisualiseCanvasInclude

/**
 * Canvases and the runs on them, as the client sees them.
 *
 * A canvas is uploaded once and never changes its photo; a run is one theme
 * applied to it. Runs are never overwritten — "try another" and "change the
 * brief" each make a new row that copies the inputs — so a canvas's history is
 * every look ever made for that room, and the newest run for a theme is what
 * that theme shows.
 *
 * Every read is scoped by owner, so an id from another account is a 404 rather
 * than a leak — the same answer as an id that never existed.
 */
@Injectable()
export class VisualiseService {
  private readonly maxOutputs: number

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly mesh: MeshService,
    private readonly briefs: BriefWriter,
    private readonly judge: LookJudge,
    @Inject(IMAGE_RENDERER) private readonly renderer: ImageRenderer,
    config: ConfigService,
  ) {
    const configured = Number(config.get<string>('VISUALISE_MAX_OUTPUTS'))
    this.maxOutputs = Number.isInteger(configured) && configured > 0 ? configured : VISUALISE_DEFAULT_OUTPUTS
  }

  // ---- Canvases ----

  /** Stores the photo and writes the row. No model is asked; that waits for a theme. */
  async createCanvas(ownerId: string, part: UploadedPart, body: CreateCanvasBodyDto): Promise<VisualiseCanvasDetail> {
    const folderId = body.folderId ? (await this.folderRow(ownerId, body.folderId)).id : null
    const venue = await prepareImage(part, 'venue')
    const stored = await this.storage.store('visualise', ownerId, venue.buffer, venue.contentType, venue.extension)
    const { name, auto } = nameForNewVenue({
      given: body.name,
      eventFunction: VISUALISE_DEFAULT_FUNCTION,
      taken: await this.namesIn(ownerId, folderId),
    })
    const row = await this.prisma.visualiseCanvas.create({
      data: {
        ownerId,
        folderId,
        name,
        nameAuto: auto,
        venueUrl: stored.url,
        venueKey: stored.key,
        venueWidth: venue.width,
        venueHeight: venue.height,
        eventFunction: VISUALISE_DEFAULT_FUNCTION,
        areaKind: VISUALISE_DEFAULT_AREA,
      },
      include: RUNS,
    })
    return this.toCanvasDetail(row)
  }

  async listCanvases(ownerId: string): Promise<VisualiseCanvasSummary[]> {
    const rows = await this.prisma.visualiseCanvas.findMany({
      where: { ownerId, archivedAt: null },
      orderBy: { updatedAt: 'desc' },
      include: RUNS,
    })
    return rows.map((row) => this.toCanvasSummary(row))
  }

  async canvasDetail(ownerId: string, id: string): Promise<VisualiseCanvasDetail> {
    return this.toCanvasDetail(await this.canvasRow(ownerId, id))
  }

  async updateCanvas(ownerId: string, id: string, dto: UpdateCanvasDto): Promise<VisualiseCanvasDetail> {
    const canvas = await this.canvasRow(ownerId, id)
    if (dto.baseImage === 'cleaned' && !canvas.cleanedUrl) throw new BadRequestException('Clean the venue first; there is no cleaned photo to render from yet.')
    // `undefined` leaves the folder alone; `null` unfiles; a uuid moves, once
    // it is confirmed to be this account's. Read off the value and not the
    // key: `plainToInstance` declares every field the class has, so
    // `'folderId' in dto` is true even for a body that never mentioned it —
    // which would quietly unfile a venue on every rename.
    const moving = dto.folderId !== undefined
    const folderId = moving && dto.folderId ? (await this.folderRow(ownerId, dto.folderId)).id : null
    const row = await this.prisma.visualiseCanvas.update({
      where: { id },
      data: {
        // A name someone typed is final: it stops following the function.
        ...(dto.name !== undefined ? { name: dto.name.trim(), nameAuto: false } : {}),
        ...(dto.eventFunction !== undefined ? { eventFunction: dto.eventFunction } : {}),
        ...(dto.areaKind !== undefined ? { areaKind: dto.areaKind } : {}),
        ...(dto.source !== undefined ? { source: dto.source } : {}),
        ...(dto.baseImage !== undefined ? { baseImage: dto.baseImage } : {}),
        ...(moving ? { folderId } : {}),
        ...(await this.followingName(canvas, { eventFunction: dto.eventFunction, name: dto.name, folderId: moving ? folderId : canvas.folderId })),
      },
      include: RUNS,
    })
    return this.toCanvasDetail(row)
  }

  // ---- Folders ----

  /**
   * The owner's folders, newest venue count and cover included.
   *
   * One query: `folderId` is a scalar on the canvas row, so nothing here joins
   * per folder. Archived folders are simply absent, and a canvas pointing at
   * one falls back to Unfiled in the client's grouping — which is why
   * archiving a folder never has to touch a venue.
   *
   * The newest venue's photo is fetched for every folder, not only the ones
   * without a cover of their own, because that is one `take: 1` inside the
   * same query — and it is what a folder falls back to the moment its cover
   * is missing.
   */
  async listFolders(ownerId: string): Promise<VisualiseFolderSummary[]> {
    const rows = await this.prisma.visualiseFolder.findMany({
      where: { ownerId, archivedAt: null },
      orderBy: { name: 'asc' },
      include: {
        _count: { select: { canvases: { where: { archivedAt: null } } } },
        canvases: {
          where: { archivedAt: null },
          orderBy: { updatedAt: 'desc' },
          take: 1,
          select: { venueUrl: true },
        },
      },
    })
    return rows.map((row) => this.toFolderSummary(row, row._count.canvases, row.canvases[0]?.venueUrl ?? null))
  }

  /**
   * The name is required, not defaulted: an empty wedding called "New wedding"
   * is one somebody has to come back and rename, and two of them are
   * indistinguishable in a list. The form asks first and nothing is written
   * until it is answered, so there is no unnamed state to fall back to here.
   */
  async createFolder(ownerId: string, dto: CreateFolderDto, cover: UploadedPart | undefined): Promise<VisualiseFolderSummary> {
    const taken = (await this.prisma.visualiseFolder.findMany({ where: { ownerId, archivedAt: null }, select: { name: true } })).map((row) => row.name)
    // Prepared and stored before the row is written: a cover that cannot be
    // read should fail the create outright rather than leave a wedding whose
    // face silently went missing.
    const stored = cover ? await this.storeCover(ownerId, cover) : null
    const row = await this.prisma.visualiseFolder.create({
      data: {
        ownerId,
        name: uniqueVenueName(dto.name.trim(), taken),
        description: text(dto.description),
        coverUrl: stored?.url ?? null,
        coverKey: stored?.key ?? null,
      },
    })
    return this.toFolderSummary(row, 0, null)
  }

  /**
   * Renames the wedding, rewrites its description, replaces its cover, or any
   * of them. An absent key is left alone, so the card's rename control can
   * send a name and nothing else.
   *
   * The old cover object is dropped only after the row points at the new one:
   * an orphaned object costs cents, a row pointing at a deleted file costs a
   * broken picture on every card.
   */
  async updateFolder(ownerId: string, id: string, dto: UpdateFolderDto, cover?: UploadedPart): Promise<VisualiseFolderSummary> {
    const before = await this.folderRow(ownerId, id)
    const stored = cover ? await this.storeCover(ownerId, cover) : null
    await this.prisma.visualiseFolder.update({
      where: { id },
      data: {
        ...(dto.name === undefined ? {} : { name: dto.name.trim() }),
        ...(dto.description === undefined ? {} : { description: text(dto.description) }),
        ...(stored ? { coverUrl: stored.url, coverKey: stored.key } : {}),
      },
    })
    if (stored && before.coverKey) await this.storage.remove(before.coverKey)
    const folder = (await this.listFolders(ownerId)).find((entry) => entry.id === id)
    if (!folder) throw new NotFoundException('Folder not found.')
    return folder
  }

  /** A cover is a card, so it is capped far below a venue photo. */
  private async storeCover(ownerId: string, part: UploadedPart): Promise<{ url: string; key: string }> {
    const image = await prepareImage(part, 'cover', VISUALISE_COVER_MAX_PIXELS)
    const stored = await this.storage.store('visualise', ownerId, image.buffer, image.contentType, image.extension)
    return { url: stored.url, key: stored.key }
  }

  private toFolderSummary(
    row: { id: string; name: string; description: string | null; coverUrl: string | null; createdAt: Date; updatedAt: Date },
    venueCount: number,
    newestVenueUrl: string | null,
  ): VisualiseFolderSummary {
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      venueCount,
      coverUrl: row.coverUrl ?? newestVenueUrl,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }
  }

  /**
   * Archives the folder and nothing else.
   *
   * The venues inside keep their `folderId` and simply stop matching a live
   * folder, so they show up under Unfiled — and restoring the folder would put
   * them back without a single canvas write. Bulk-unfiling them here would be
   * the same result today and impossible to undo tomorrow.
   */
  async archiveFolder(ownerId: string, id: string): Promise<{ id: string }> {
    await this.folderRow(ownerId, id)
    await this.prisma.visualiseFolder.update({ where: { id }, data: { archivedAt: new Date() } })
    return { id }
  }

  /** The one reference photo, stored beside the venue. Choosing it as the source is implied. */
  async setReference(ownerId: string, id: string, part: UploadedPart): Promise<VisualiseCanvasDetail> {
    await this.canvasRow(ownerId, id)
    const reference = await prepareImage(part, 'reference')
    const stored = await this.storage.store('visualise', ownerId, reference.buffer, reference.contentType, reference.extension)
    const row = await this.prisma.visualiseCanvas.update({
      where: { id },
      data: { referenceUrl: stored.url, referenceKey: stored.key, source: 'reference' },
      include: RUNS,
    })
    return this.toCanvasDetail(row)
  }

  /**
   * Asks for the bare room. Queued for the worker like a run; the client
   * polls the canvas. Never started on the server's own initiative — it is a
   * paid step, and sometimes the decoration in the photo is the point.
   */
  async clean(ownerId: string, id: string): Promise<VisualiseCanvasDetail> {
    this.ensureRunnable()
    const canvas = await this.canvasRow(ownerId, id)
    if (CLEAN_IN_PROGRESS.includes(canvas.cleanStatus as CleanStatus)) return this.toCanvasDetail(canvas)
    const row = await this.prisma.visualiseCanvas.update({
      where: { id },
      data: { cleanStatus: 'pending', cleanError: null },
      include: RUNS,
    })
    return this.toCanvasDetail(row)
  }

  /**
   * One stored picture, handed back for saving.
   *
   * The bucket is public-read, so the browser could fetch the bytes itself —
   * but it cannot *save* them: `download` on a link is ignored across
   * origins, and reading them with `fetch` needs a CORS header the bucket
   * does not send, so the browser opens the photo in a tab instead. Coming
   * through here the response is same-origin and says `attachment`, which is
   * what makes it a download with the name the decorator expects.
   *
   * Which picture: the named look, else the cleaned room, else the upload.
   * All three are found through the canvas, so an id from another account is
   * a 404 rather than someone else's venue.
   */
  async file(ownerId: string, canvasId: string, outputId: string | undefined, name: string | undefined): Promise<{ readonly body: Buffer; readonly filename: string }> {
    const canvas = await this.canvasRow(ownerId, canvasId)
    const output = outputId ? canvas.runs.flatMap((run) => run.outputs).find((candidate) => candidate.id === outputId) : null
    if (outputId && !output) throw new NotFoundException('That look is not on this canvas.')
    const url = output?.url ?? canvas.cleanedUrl ?? canvas.venueUrl
    if (!this.storage.owns(url)) throw new BadRequestException('That picture is not stored on this server.')
    const response = await fetch(url, { signal: AbortSignal.timeout(30_000) })
    if (!response.ok) throw new BadGatewayException(`The picture could not be read (${response.status}).`)
    return { body: Buffer.from(await response.arrayBuffer()), filename: safeFilename(name, canvas.name) }
  }

  /** Archives the canvas; its runs go with it in every list, and the files stay until a sweep. */
  async archiveCanvas(ownerId: string, id: string): Promise<{ id: string }> {
    await this.canvasRow(ownerId, id)
    await this.prisma.visualiseCanvas.update({ where: { id }, data: { archivedAt: new Date() } })
    return { id }
  }

  // ---- Runs ----

  /**
   * Queues a theme on a canvas and returns before any model is asked. The
   * worker picks it up within a few seconds; the client polls `detail`.
   *
   * The function and area given here are written back to the canvas, so the
   * next theme is dressed for the same evening without being asked again.
   */
  async createRun(ownerId: string, canvasId: string, dto: CreateRunDto): Promise<VisualisationDetail> {
    this.ensureRunnable()
    const canvas = await this.canvasRow(ownerId, canvasId)
    // A theme, or the canvas's own reference photo; the stylist has to be shown a look to take.
    const theme = dto.themeId ? resolveTheme(dto.themeId) : null
    if (theme?.kind === 'board') await this.board(ownerId, theme.moodBoardId)
    if (!theme && !canvas.referenceUrl) throw new BadRequestException('Upload a reference photo, or pick a theme.')
    const eventFunction = (dto.eventFunction ?? canvas.eventFunction) as EventFunction
    const areaKind = dto.areaKind ?? canvas.areaKind

    // Always written, even unchanged: it is also what moves the canvas to the top of the list.
    await this.prisma.visualiseCanvas.update({
      where: { id: canvas.id },
      data: {
        eventFunction,
        areaKind,
        source: theme ? 'moodboard' : 'reference',
        ...(await this.followingName(canvas, { eventFunction, folderId: canvas.folderId })),
      },
    })
    const row = await this.prisma.visualisation.create({
      data: {
        ownerId,
        canvasId: canvas.id,
        moodBoardId: theme?.kind === 'board' ? theme.moodBoardId : null,
        presetId: theme?.kind === 'preset' ? theme.preset.id : null,
        referenceUrl: theme ? null : canvas.referenceUrl,
        referenceKey: theme ? null : canvas.referenceKey,
        eventFunction,
        areaKind,
        notes: dto.notes?.trim() || null,
        requested: this.countFor(dto.count),
      },
      include: { outputs: true },
    })
    return this.toDetail(row)
  }

  async detail(ownerId: string, id: string): Promise<VisualisationDetail> {
    return this.toDetail(await this.row(ownerId, id))
  }

  /**
   * A new run from the same inputs and the same brief: only the render is
   * paid for again. Different seeds, so it is a different set of looks.
   */
  async regenerate(ownerId: string, id: string): Promise<VisualisationDetail> {
    this.ensureRunnable()
    const source = await this.row(ownerId, id)
    if (!readBrief(source.brief)) throw new BadRequestException('This run has no brief yet to render from. Wait for it, or start a new one.')
    const row = await this.prisma.visualisation.create({
      data: { ...copyInputs(source), brief: source.brief as Prisma.InputJsonValue },
      include: { outputs: true },
    })
    await this.touch(source.canvasId)
    return this.toDetail(row)
  }

  /**
   * A new run with the brief written again from the user's edits. The notes
   * and the concept they typed outrank the theme, exactly as in the prompt.
   */
  async rebrief(ownerId: string, id: string, dto: RebriefVisualisationDto): Promise<VisualisationDetail> {
    this.ensureRunnable()
    const source = await this.row(ownerId, id)
    const notes = [source.notes?.trim(), dto.notes?.trim(), dto.concept?.trim() ? `Concept as edited by the couple: ${dto.concept.trim()}` : null]
      .filter((part): part is string => !!part)
      .join('\n\n')
    const row = await this.prisma.visualisation.create({
      data: { ...copyInputs(source), notes: notes || null, brief: Prisma.DbNull },
      include: { outputs: true },
    })
    await this.touch(source.canvasId)
    return this.toDetail(row)
  }

  /**
   * What a run will cost before it is started, so the button can say.
   *
   * The render is the provider's list price times the count; the brief and
   * the judge are token estimates from the same price list. Either is null
   * when the list does not know, and the total is null if any part is — an
   * estimate that quietly drops a term is worse than none. `maxUsd` is the
   * ceiling: every look drifting, rendered once more and judged again.
   */
  estimate(count?: number): VisualisationEstimate {
    const n = this.countFor(count)
    const perImage = this.renderer.pricePerImage()
    const render = perImage === null ? null : perImage.mul(n)
    const brief = this.mesh.estimateTokens(this.briefs.model, BRIEF_PROMPT_TOKENS, BRIEF_COMPLETION_TOKENS)
    const check = this.mesh.estimateTokens(this.judge.model, CHECK_PROMPT_TOKENS, CHECK_COMPLETION_TOKENS)
    const checks = check === null ? null : check.mul(n)
    const total = render !== null && brief !== null && checks !== null ? render.add(brief).add(checks) : null
    return {
      renderer: this.renderer.name,
      model: this.renderer.model,
      configured: this.renderer.configured,
      count: n,
      perImageUsd: perImage?.toFixed(6) ?? null,
      renderUsd: render?.toFixed(6) ?? null,
      briefUsd: brief?.toFixed(6) ?? null,
      totalUsd: total?.toFixed(6) ?? null,
      checkUsd: check?.toFixed(6) ?? null,
      maxUsd: render !== null && brief !== null && checks !== null ? render.mul(2).add(brief).add(checks.mul(2)).toFixed(6) : null,
      cleanUsd: perImage?.toFixed(6) ?? null,
    }
  }

  /**
   * One look, rendered once more. The run goes back through the worker with
   * the output named, so the same gate judges the new attempt and the better
   * of the two is what stays. Only the render and its check are paid for.
   */
  async retryOutput(ownerId: string, id: string, outputId: string): Promise<VisualisationDetail> {
    this.ensureRunnable()
    const source = await this.row(ownerId, id)
    if (source.status !== 'ready') throw new BadRequestException('Wait for this run to finish before trying a look again.')
    if (!readBrief(source.brief)) throw new BadRequestException('This run has no brief to render from.')
    if (!source.outputs.some((output) => output.id === outputId)) throw new NotFoundException('That look is not on this run.')
    const row = await this.prisma.visualisation.update({
      where: { id: source.id },
      data: { status: 'pending', retryOutputId: outputId, error: null, completedAt: null },
      include: { outputs: { orderBy: { createdAt: 'asc' } } },
    })
    await this.touch(source.canvasId)
    return this.toDetail(row)
  }

  private ensureRunnable(): void {
    this.mesh.ensureConfigured('Visualise')
    if (!this.renderer.configured) {
      throw new ServiceUnavailableException(`Rendering is not configured on this server (${this.renderer.reason}).`)
    }
  }

  private countFor(requested: number | undefined): number {
    return Math.max(1, Math.min(this.maxOutputs, requested ?? Math.min(VISUALISE_DEFAULT_OUTPUTS, this.maxOutputs)))
  }

  /** A run on the canvas is activity on the canvas: it moves to the top of the list. */
  private async touch(canvasId: string): Promise<void> {
    await this.prisma.visualiseCanvas.update({ where: { id: canvasId }, data: { updatedAt: new Date() } })
  }

  /** This account's live folder, or a 404 — the same answer as one that never existed. */
  private async folderRow(ownerId: string, id: string): Promise<{ id: string; coverKey: string | null }> {
    const row = await this.prisma.visualiseFolder.findFirst({ where: { id, ownerId, archivedAt: null }, select: { id: true, coverKey: true } })
    if (!row) throw new NotFoundException('Folder not found.')
    return row
  }

  /** The venue names already used in one folder, for de-duplication. Unfiled is a folder here. */
  private async namesIn(ownerId: string, folderId: string | null, except?: string): Promise<string[]> {
    const rows = await this.prisma.visualiseCanvas.findMany({
      where: { ownerId, folderId, archivedAt: null, ...(except ? { id: { not: except } } : {}) },
      select: { name: true },
    })
    return rows.map((row) => row.name)
  }

  /**
   * The name a canvas should now carry, when its function changed and nobody
   * has ever typed a name for it.
   *
   * Returns an empty patch in every other case, so callers can spread it
   * unconditionally. Both write paths need it: the chips on the canvas page go
   * through `updateCanvas`, and pressing Generate with a different function
   * goes through `createRun`.
   */
  private async followingName(
    canvas: { readonly id: string; readonly ownerId: string; readonly nameAuto: boolean; readonly eventFunction: string },
    next: { readonly eventFunction?: EventFunction; readonly name?: string; readonly folderId: string | null },
  ): Promise<{ name?: string }> {
    if (next.name !== undefined) return {}
    if (!canvas.nameAuto) return {}
    if (next.eventFunction === undefined || next.eventFunction === canvas.eventFunction) return {}
    const taken = await this.namesIn(canvas.ownerId, next.folderId, canvas.id)
    return { name: uniqueVenueName(venueNameFor(next.eventFunction), taken) }
  }

  private async canvasRow(ownerId: string, id: string): Promise<CanvasRow> {
    const row = await this.prisma.visualiseCanvas.findFirst({ where: { id, ownerId, archivedAt: null }, include: RUNS })
    if (!row) throw new NotFoundException('Canvas not found.')
    return row
  }

  private async row(ownerId: string, id: string): Promise<RunRow> {
    const row = await this.prisma.visualisation.findFirst({
      where: { id, ownerId, archivedAt: null },
      include: { outputs: { orderBy: { createdAt: 'asc' } } },
    })
    if (!row) throw new NotFoundException('Visualisation not found.')
    return row
  }

  private async board(ownerId: string, id: string): Promise<void> {
    const board = await this.prisma.moodBoard.findFirst({ where: { id, ownerId }, select: { id: true } })
    if (!board) throw new NotFoundException('Mood board not found.')
  }

  private toCanvasSummary(row: CanvasRow): VisualiseCanvasSummary {
    const newest = row.runs[0]
    return {
      id: row.id,
      name: row.name,
      folderId: row.folderId,
      venueUrl: row.venueUrl,
      venueWidth: row.venueWidth,
      venueHeight: row.venueHeight,
      eventFunction: row.eventFunction as EventFunction,
      areaKind: row.areaKind as AreaKind,
      source: row.source as StyleSource,
      referenceUrl: row.referenceUrl,
      cleanedUrl: row.cleanedUrl,
      cleanStatus: row.cleanStatus as CleanStatus,
      cleanError: row.cleanError,
      cleanCostUsd: row.cleanCostUsd.toString(),
      baseImage: row.baseImage as BaseImage,
      lastRun: newest ? this.toSummary(newest) : null,
      runCount: row.runs.length,
      videoCount: row._count.videos,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }
  }

  private toCanvasDetail(row: CanvasRow): VisualiseCanvasDetail {
    return { ...this.toCanvasSummary(row), runs: row.runs.map((run) => this.toDetail(run)) }
  }

  private toSummary(row: RunRow): VisualisationSummary {
    return {
      id: row.id,
      canvasId: row.canvasId,
      status: row.status as VisualisationStatus,
      eventFunction: row.eventFunction as EventFunction,
      areaKind: row.areaKind as AreaKind,
      notes: row.notes,
      moodBoardId: row.moodBoardId,
      presetId: row.presetId,
      themeId: row.moodBoardId ?? row.presetId ?? null,
      referenceUrl: row.referenceUrl,
      thumbnailUrl: row.outputs[0]?.url ?? null,
      outputCount: row.outputs.length,
      costUsd: row.costUsd.toString(),
      error: row.error,
      createdAt: row.createdAt.toISOString(),
      completedAt: row.completedAt?.toISOString() ?? null,
    }
  }

  private toDetail(row: RunRow): VisualisationDetail {
    return { ...this.toSummary(row), brief: readBrief(row.brief), outputs: row.outputs.map(toOutput) }
  }
}

/**
 * The name a download arrives under.
 *
 * The client composes it — it knows which theme and which look is on screen —
 * but it travels in a header, so it is rebuilt here from the characters a
 * file name may have and nothing else. Anything odd falls back to the
 * canvas's own name.
 */
export function safeFilename(given: string | undefined, canvasName: string): string {
  const slug = (text: string): string => text.toLowerCase().replace(/\.jpe?g$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80)
  return `${slug(given ?? '') || slug(canvasName) || 'venue'}.jpg`
}

/** Everything a new run copies from the one it is based on. */
function copyInputs(source: Visualisation): Omit<Prisma.VisualisationUncheckedCreateInput, 'id' | 'brief' | 'status' | 'error' | 'costUsd' | 'createdAt' | 'updatedAt' | 'completedAt' | 'archivedAt'> {
  return {
    ownerId: source.ownerId,
    canvasId: source.canvasId,
    referenceUrl: source.referenceUrl,
    referenceKey: source.referenceKey,
    moodBoardId: source.moodBoardId,
    presetId: source.presetId,
    eventFunction: source.eventFunction,
    areaKind: source.areaKind,
    notes: source.notes,
    requested: source.requested,
  }
}

function toOutput(row: OutputRow): VisualisationOutput {
  return { id: row.id, url: row.url, seed: row.seed, width: row.width, height: row.height, check: readLookCheck(row.check), attempt: row.attempt, createdAt: row.createdAt.toISOString() }
}

/**
 * A typed-in line, or nothing at all.
 *
 * Multipart has no concept of an absent text field: a form submitted with the
 * description left blank sends `''`. Storing that would give a wedding an
 * empty description that reads as "written, and empty" everywhere downstream,
 * so whitespace-only becomes null here, once.
 */
function text(value: string | undefined): string | null {
  const trimmed = value?.trim()
  return trimmed ? trimmed : null
}
