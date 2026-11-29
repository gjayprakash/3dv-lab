import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Prisma, type VisualiseVideo } from '@prisma/client'
import type { VideoAspect, VideoCapabilities, VideoCheck, VideoEstimate, VideoResolution, VideoSettings, VisualiseVideoStatus, VisualiseVideoSummary } from '@venue/shared'
import { VIDEO_IN_PROGRESS } from '@venue/shared'
import { isRecord } from '../common/json'
import { PrismaService } from '../prisma/prisma.service'
import { MeshService } from '../mesh/mesh.service'
import { VideoChecker } from './video-check'
import { VIDEO_RENDERER } from './video-renderer.provider'
import { VIDEO_WALK, type VideoRenderer } from './video-renderer'
import type { CreateVideoDto } from './visualise.dto'

/** The check is a few thousand tokens of video and a short answer; used for the estimate only. */
const CHECK_PROMPT_TOKENS = 12_000
const CHECK_COMPLETION_TOKENS = 200

/** How many walkthroughs one account may ask for in a day, unless the deployment says otherwise. */
const DEFAULT_DAILY_LIMIT = 10

/**
 * Walkthrough videos: what may be asked for, what it will cost, and what has
 * been made.
 *
 * The rules here exist because a video is the most expensive thing this
 * product does and the slowest to find out about. So the settings are checked
 * against what the model actually supports before anything is spent, only one
 * film per account is ever in flight, and the day has a ceiling — each
 * refused with a sentence a person can act on rather than a 500.
 */
@Injectable()
export class VisualiseVideoService {
  private readonly dailyLimit: number

  constructor(
    private readonly prisma: PrismaService,
    private readonly mesh: MeshService,
    private readonly checker: VideoChecker,
    @Inject(VIDEO_RENDERER) private readonly renderer: VideoRenderer,
    config: ConfigService,
  ) {
    const configured = Number(config.get<string>('VISUALISE_VIDEO_DAILY_LIMIT'))
    this.dailyLimit = Number.isInteger(configured) && configured > 0 ? configured : DEFAULT_DAILY_LIMIT
  }

  capabilities(): VideoCapabilities {
    return this.renderer.capabilities()
  }

  /**
   * What a walkthrough costs before it is asked for.
   *
   * Two numbers, because there are two possible bills: what one attempt
   * costs, and what it costs if the film drifts and is filmed again. The
   * button shows both, so the second charge is never a surprise.
   */
  estimate(settings: VideoSettings): VideoEstimate {
    const perSecond = this.renderer.pricePerSecond(settings)
    const clip = perSecond ? perSecond.mul(settings.durationSeconds) : this.clipPrice(settings)
    if (!clip) return { configured: this.renderer.configured, perAttemptUsd: null, maxUsd: null }
    const check = this.mesh.estimateTokens(this.checker.model, CHECK_PROMPT_TOKENS, CHECK_COMPLETION_TOKENS) ?? new Prisma.Decimal(0)
    const perAttempt = clip.add(check)
    return { configured: this.renderer.configured, perAttemptUsd: perAttempt.toFixed(6), maxUsd: perAttempt.mul(2).toFixed(6) }
  }

  /** A model billed per finished clip rather than per second knows its own total. */
  private clipPrice(settings: VideoSettings): Prisma.Decimal | null {
    const renderer = this.renderer as VideoRenderer & { priceForClip?: (s: VideoSettings) => Prisma.Decimal | null }
    return renderer.priceForClip?.(settings) ?? null
  }

  /**
   * Queues a walkthrough and returns at once; the worker picks it up within a
   * few seconds and the client polls the row.
   */
  async create(ownerId: string, canvasId: string, dto: CreateVideoDto): Promise<VisualiseVideoSummary> {
    if (!this.renderer.configured) {
      throw new ServiceUnavailableException(`Video is not configured on this server (${this.renderer.reason}).`)
    }
    const settings = this.validate(dto)

    const canvas = await this.prisma.visualiseCanvas.findFirst({ where: { id: canvasId, ownerId, archivedAt: null }, select: { id: true } })
    if (!canvas) throw new NotFoundException('Canvas not found.')

    // The look has to be on this canvas, and finished: a film starts from a picture that exists.
    const output = await this.prisma.visualisationOutput.findFirst({
      where: { id: dto.outputId, visualisation: { canvasId, ownerId, archivedAt: null, status: 'ready' } },
      select: { id: true, url: true },
    })
    if (!output) throw new NotFoundException('That look is not on this canvas.')

    await this.ensureWithinLimits(ownerId)

    const row = await this.prisma.visualiseVideo.create({
      data: {
        ownerId,
        canvasId,
        outputId: output.id,
        posterUrl: output.url,
        prompt: VIDEO_WALK,
        durationSeconds: settings.durationSeconds,
        resolution: settings.resolution,
        aspect: settings.aspect,
        audio: settings.audio,
        provider: this.renderer.name,
        model: this.renderer.model,
      },
    })
    return toVideoSummary(row)
  }

  /**
   * The settings, against what this model can actually do.
   *
   * Refused rather than quietly adjusted: a decorator who picked ten seconds
   * and paid for five would be right to be annoyed, and the modal only ever
   * offers these values anyway — anything else is a stale tab or a script.
   */
  private validate(dto: CreateVideoDto): VideoSettings {
    const caps = this.renderer.capabilities()
    if (!caps.durations.includes(dto.durationSeconds)) {
      throw new BadRequestException(`${this.renderer.model} makes videos of ${caps.durations.join(', ')} seconds.`)
    }
    if (!caps.resolutions.includes(dto.resolution)) {
      throw new BadRequestException(`${this.renderer.model} films at ${caps.resolutions.join(' or ')}.`)
    }
    if (!caps.aspects.includes(dto.aspect)) {
      throw new BadRequestException(`${this.renderer.model} films in ${caps.aspects.join(' or ')}.`)
    }
    if (dto.audio && !caps.audio) {
      throw new BadRequestException(`${this.renderer.model} does not record sound.`)
    }
    return { durationSeconds: dto.durationSeconds, resolution: dto.resolution, aspect: dto.aspect, audio: dto.audio }
  }

  /**
   * One at a time, and not too many in a day.
   *
   * The first is about the GPU and the wait — two films at once is two slow
   * films. The second is about the bill: a loop that asks for a walkthrough
   * every few seconds would be expensive before anyone noticed.
   */
  private async ensureWithinLimits(ownerId: string): Promise<void> {
    const inFlight = await this.prisma.visualiseVideo.count({ where: { ownerId, status: { in: [...VIDEO_IN_PROGRESS] as never }, archivedAt: null } })
    if (inFlight > 0) throw new ForbiddenException('One walkthrough at a time. Wait for the one in progress to finish.')

    const since = new Date(Date.now() - 24 * 60 * 60 * 1000)
    const today = await this.prisma.visualiseVideo.count({ where: { ownerId, createdAt: { gte: since } } })
    if (today >= this.dailyLimit) {
      throw new ForbiddenException(`That is ${this.dailyLimit} walkthroughs in a day, which is the limit here. Try again tomorrow.`)
    }
  }

  async listForCanvas(ownerId: string, canvasId: string): Promise<VisualiseVideoSummary[]> {
    const rows = await this.prisma.visualiseVideo.findMany({
      where: { canvasId, ownerId, archivedAt: null },
      orderBy: { createdAt: 'desc' },
    })
    return rows.map(toVideoSummary)
  }

  async detail(ownerId: string, id: string): Promise<VisualiseVideoSummary> {
    return toVideoSummary(await this.row(ownerId, id))
  }

  /** The bytes, for the download route. */
  async file(ownerId: string, id: string): Promise<{ readonly url: string; readonly filename: string }> {
    const row = await this.row(ownerId, id)
    if (!row.url) throw new NotFoundException('That walkthrough has not finished yet.')
    const when = row.completedAt ?? row.createdAt
    const stamp = when.toISOString().slice(0, 10).replace(/-/g, '')
    return { url: row.url, filename: `walkthrough-${stamp}.mp4` }
  }

  /** Archived, not deleted: the file stays until a sweep, like every other upload. */
  async archive(ownerId: string, id: string): Promise<{ id: string }> {
    const row = await this.row(ownerId, id)
    await this.prisma.visualiseVideo.update({ where: { id: row.id }, data: { archivedAt: new Date() } })
    return { id: row.id }
  }

  /** Brings one back, for the undo a deletion offers. */
  async restore(ownerId: string, id: string): Promise<VisualiseVideoSummary> {
    const row = await this.prisma.visualiseVideo.findFirst({ where: { id, ownerId } })
    if (!row) throw new NotFoundException('Walkthrough not found.')
    return toVideoSummary(await this.prisma.visualiseVideo.update({ where: { id }, data: { archivedAt: null } }))
  }

  private async row(ownerId: string, id: string): Promise<VisualiseVideo> {
    const row = await this.prisma.visualiseVideo.findFirst({ where: { id, ownerId, archivedAt: null } })
    if (!row) throw new NotFoundException('Walkthrough not found.')
    return row
  }
}

/** The row as the client reads it. */
export function toVideoSummary(row: VisualiseVideo): VisualiseVideoSummary {
  return {
    id: row.id,
    canvasId: row.canvasId,
    outputId: row.outputId,
    prompt: row.prompt,
    durationSeconds: row.durationSeconds,
    resolution: row.resolution as VideoResolution,
    aspect: row.aspect as VideoAspect,
    audio: row.audio,
    provider: row.provider,
    model: row.model,
    status: row.status as VisualiseVideoStatus,
    error: row.error,
    url: row.url,
    posterUrl: row.posterUrl,
    bytes: row.bytes,
    width: row.width,
    height: row.height,
    durationMs: row.durationMs,
    costUsd: row.costUsd.toString(),
    check: readCheck(row.check),
    createdAt: row.createdAt.toISOString(),
    completedAt: row.completedAt?.toISOString() ?? null,
  }
}

/** The verdict column, checked rather than trusted; null when absent or malformed. */
export function readCheck(value: unknown): VideoCheck | null {
  if (!isRecord(value)) return null
  const verdict = value.verdict
  if (verdict !== 'pass' && verdict !== 'drift' && verdict !== 'fail' && verdict !== 'unchecked') return null
  const method = value.method === 'video' || value.method === 'frames' ? value.method : 'none'
  return {
    verdict,
    score: typeof value.score === 'number' ? value.score : null,
    notes: Array.isArray(value.notes) ? value.notes.filter((note): note is string => typeof note === 'string') : [],
    method,
  }
}
