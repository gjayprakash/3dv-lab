import { Inject, Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Interval } from '@nestjs/schedule'
import { Prisma, type VisualiseVideo } from '@prisma/client'
import sharp, { type Sharp } from 'sharp'
import type { VideoCheck } from '@venue/shared'
import { PrismaService } from '../prisma/prisma.service'
import { StorageService } from '../storage/storage.service'
import { MeshService } from '../mesh/mesh.service'
import { readMp4 } from './mp4'
import { VideoChecker } from './video-check'
import { VIDEO_NEGATIVE, assembleVideoPrompt, type VideoRenderer } from './video-renderer'
import { VIDEO_RENDERER } from './video-renderer.provider'
import { readBrief } from './visualise-worker.service'

/** The provider is polled on this beat; a film takes one to three minutes. */
const TICK_MS = 5000
/** Nothing this provider makes takes ten minutes. Past it, the job is not coming back. */
const GIVE_UP_AFTER_MS = 10 * 60_000
/** A row nobody has touched for this long lost its process to a restart or a crash. */
const STALE_AFTER_MS = 15 * 60_000
/** What the model is sent as its first frame. Bigger buys nothing: the provider re-encodes to its own resolution. */
const FRAME_LONG_EDGE = 1280
const JPEG_QUALITY = 90
/** A look whose shape is within this of the film's is simply resized; further off, it is fitted whole with soft bands. */
const SAME_SHAPE_TOLERANCE = 0.02
/** How soft the bands are: soft enough to read as "not the photograph", not so soft they turn to flat colour. */
const BAND_BLUR_SIGMA = 30
const BAND_BRIGHTNESS = 0.8

@Injectable()
export class VisualiseVideoWorkerService {
  private readonly logger = new Logger(VisualiseVideoWorkerService.name)
  private readonly concurrency: number
  private ticking = false

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly mesh: MeshService,
    private readonly checker: VideoChecker,
    @Inject(VIDEO_RENDERER) private readonly renderer: VideoRenderer,
    config: ConfigService,
  ) {
    const configured = Number(config.get<string>('VISUALISE_VIDEO_CONCURRENCY'))
    this.concurrency = Number.isInteger(configured) && configured > 0 ? configured : 1
  }

  /**
   * One beat: bury what died, ask after what is filming, start what is
   * waiting.
   *
   * Polling from the tick rather than from a loop inside each job is what
   * makes a restart free. The provider's job id is on the row before the
   * first poll, so a process that comes back up simply carries on asking
   * after the same film — it never pays for a second one.
   */
  @Interval(TICK_MS)
  async tick(): Promise<void> {
    if (this.ticking) return
    this.ticking = true
    try {
      await this.releaseAbandoned()
      await this.pollRunning()
      await this.startQueued()
    } catch (cause) {
      this.logger.error(`tick: ${message(cause)}`)
    } finally {
      this.ticking = false
    }
  }

  private async releaseAbandoned(): Promise<void> {
    const dead = await this.prisma.visualiseVideo.updateMany({
      where: { status: { in: ['generating', 'checking', 'saving'] }, updatedAt: { lt: new Date(Date.now() - STALE_AFTER_MS) } },
      data: { status: 'failed', error: 'The video service stopped answering. Nothing further was charged.', completedAt: new Date() },
    })
    if (dead.count > 0) this.logger.warn(`released ${dead.count} abandoned walkthrough${dead.count === 1 ? '' : 's'}`)
  }

  /** Every film in flight, asked after once. */
  private async pollRunning(): Promise<void> {
    const running = await this.prisma.visualiseVideo.findMany({
      where: { status: 'generating', providerJobId: { not: null }, archivedAt: null },
      orderBy: { createdAt: 'asc' },
      take: Math.max(2, this.concurrency * 2),
    })
    for (const row of running) {
      try {
        await this.pollOne(row)
      } catch (cause) {
        this.logger.warn(`poll ${row.id}: ${message(cause)}`)
        await this.beat(row.id)
      }
    }
  }

  private async pollOne(row: VisualiseVideo): Promise<void> {
    if (!row.providerJobId) return
    if (Date.now() - row.createdAt.getTime() > GIVE_UP_AFTER_MS) {
      await this.fail(row.id, 'The video took longer than ten minutes, so we stopped waiting.')
      return
    }
    const answer = await this.renderer.poll(row.providerJobId)
    if (answer.state === 'running') {
      await this.beat(row.id)
      return
    }
    if (answer.state === 'failed' || !answer.video) {
      await this.fail(row.id, answer.error ?? 'The video service could not make this one.')
      return
    }

    await this.prisma.visualiseVideo.update({ where: { id: row.id }, data: { status: 'checking', updatedAt: new Date() } })
    const video = await answer.video()
    await this.charge(row.id, await this.record(row, answer.costUsd))
    await this.settle(row, video)
  }

  /**
   * The film is here. Watch it, and then decide: keep it, or walk it once
   * more, more gently.
   *
   * The first attempt is stored either way, because it has been paid for. If
   * a second attempt comes back better, it takes its place and the first is
   * removed from the bucket; if it comes back worse, the first is what the
   * user sees, with its verdict shown honestly beside it.
   */
  private async settle(row: VisualiseVideo, video: Buffer): Promise<void> {
    const look = row.posterUrl ? await this.fetch(row.posterUrl).catch(() => null) : null
    const { check, eventId } = look
      ? await this.checker.check({ userId: row.ownerId, feature: 'visualise' }, { look, video, durationSeconds: row.durationSeconds })
      : { check: { verdict: 'unchecked', score: null, notes: ['the look this film started from could not be read'], method: 'none' } as VideoCheck, eventId: null }
    await this.charge(row.id, eventId)

    const stored = await this.store(row, video, check)
    const firstAttempt = row.attempts <= 1
    const shouldRetry = firstAttempt && (check.verdict === 'drift' || check.verdict === 'fail')
    if (!shouldRetry) {
      await this.finish(row.id, stored, check)
      return
    }

    // One more, walking more gently. The price of this second attempt was in
    // the estimate before anything was spent.
    this.logger.log(`walkthrough ${row.id}: ${check.verdict}; filming once more, more gently`)
    try {
      const started = await this.begin({ ...row, url: stored.url, key: stored.key }, true)
      await this.prisma.visualiseVideo.update({
        where: { id: row.id },
        data: { status: 'generating', providerJobId: started.jobId, attempts: { increment: 1 }, url: stored.url, key: stored.key, check: check as unknown as Prisma.InputJsonValue, updatedAt: new Date() },
      })
    } catch (cause) {
      // The retry could not even be started: keep what we have rather than lose it.
      this.logger.warn(`retry ${row.id}: ${message(cause)}`)
      await this.finish(row.id, stored, check)
    }
  }

  /** The better of two films: the one the checker liked more, with a pass always beating a drift. */
  private better(a: VideoCheck | null, b: VideoCheck | null): boolean {
    const rank = (check: VideoCheck | null): number => (check?.verdict === 'pass' ? 3 : check?.verdict === 'drift' ? 2 : check?.verdict === 'unchecked' ? 1 : 0)
    if (rank(a) !== rank(b)) return rank(a) > rank(b)
    return (a?.score ?? 0) > (b?.score ?? 0)
  }

  private async startQueued(): Promise<void> {
    while (true) {
      const filming = await this.prisma.visualiseVideo.count({ where: { status: { in: ['generating', 'checking', 'saving'] }, archivedAt: null } })
      if (filming >= this.concurrency) return
      const claimed = await this.claim()
      if (!claimed) return
      try {
        const started = await this.begin(claimed, false)
        await this.prisma.visualiseVideo.update({
          where: { id: claimed.id },
          data: { providerJobId: started.jobId, attempts: { increment: 1 }, finalPrompt: started.finalPrompt, updatedAt: new Date() },
        })
        this.logger.log(`walkthrough ${claimed.id}: filming ${claimed.durationSeconds}s at ${claimed.resolution} ${claimed.aspect} on ${this.renderer.model}`)
      } catch (cause) {
        // Nothing was started, so nothing was charged; the row says why.
        this.logger.warn(`start ${claimed.id}: ${message(cause)}`)
        await this.fail(claimed.id, message(cause))
      }
    }
  }

  /** The oldest queued row, marked as being filmed in the same statement. */
  private async claim(): Promise<VisualiseVideo | null> {
    const rows = await this.prisma.$queryRaw<VisualiseVideo[]>`
      UPDATE "visualise_videos"
      SET "status" = 'generating', "updatedAt" = NOW()
      WHERE "id" = (
        SELECT "id" FROM "visualise_videos"
        WHERE "status" = 'queued' AND "archivedAt" IS NULL
        ORDER BY "createdAt"
        FOR UPDATE SKIP LOCKED
        LIMIT 1
      )
      RETURNING *`
    return rows[0] ?? null
  }

  /**
   * Everything the provider is given: the look, whole, as the first frame,
   * and the instruction assembled around what the stylist read in the room.
   *
   * Only the look. The bare room and a sibling look were sent beside it as
   * references once, and the films showed the decoration arriving piece by
   * piece — the model, shown the undressed room too, filmed the difference.
   */
  private async begin(row: VisualiseVideo, steadier: boolean): Promise<{ readonly jobId: string; readonly finalPrompt: string }> {
    const output = row.outputId
      ? await this.prisma.visualisationOutput.findUnique({ where: { id: row.outputId }, include: { visualisation: { select: { brief: true } } } })
      : null
    const lookUrl = output?.url ?? row.posterUrl
    if (!lookUrl) throw new Error('The look this walkthrough starts from is gone.')

    const { frame, padded } = await this.frame(await this.fetch(lookUrl), row.aspect)
    const brief = readBrief(output?.visualisation.brief)
    const finalPrompt = assembleVideoPrompt({
      keep: brief?.venueRead.keep ?? [],
      lighting: brief?.venueRead.lighting ?? '',
      padded,
      steadier,
    })
    const { jobId } = await this.renderer.start({
      firstFrame: frame,
      prompt: finalPrompt,
      negative: VIDEO_NEGATIVE,
      durationSeconds: row.durationSeconds,
      resolution: row.resolution,
      aspect: row.aspect,
      audio: row.audio,
      // A different seed, or the second attempt is the first one again.
      ...(steadier ? { seed: Math.floor(Math.random() * 1_000_000) } : {}),
    })
    return { jobId, finalPrompt }
  }

  /**
   * The look, whole, in the shape that was asked for.
   *
   * Never cropped: the model follows this frame more closely than any
   * wording, so whatever a crop lost, the film would lose too — and the first
   * films lost the ceiling to fit 16:9 and most of the room to fit 9:16. A
   * look that is already the film's shape is simply resized. One that is not
   * is fitted inside it, whole, over a softened, darkened copy of itself, so
   * the model sees the entire venue in the middle and reads the bands as room
   * it has not been shown yet rather than as a border. The prompt says the
   * same in words.
   */
  private async frame(image: Buffer, aspect: string): Promise<{ readonly frame: Buffer; readonly padded: boolean }> {
    const portrait = aspect === '9:16'
    const width = portrait ? Math.round((FRAME_LONG_EDGE * 9) / 16) : FRAME_LONG_EDGE
    const height = portrait ? FRAME_LONG_EDGE : Math.round((FRAME_LONG_EDGE * 9) / 16)
    const jpeg = (pipeline: Sharp): Promise<Buffer> => pipeline.jpeg({ quality: JPEG_QUALITY, mozjpeg: true }).toBuffer()

    const { width: lookWidth, height: lookHeight } = await sharp(image).metadata()
    const sameShape = !!lookWidth && !!lookHeight && Math.abs(lookWidth / lookHeight - width / height) <= SAME_SHAPE_TOLERANCE
    if (sameShape) return { frame: await jpeg(sharp(image).resize({ width, height, fit: 'fill' })), padded: false }

    const picture = await sharp(image).resize({ width, height, fit: 'inside' }).toBuffer()
    const bands = sharp(image).resize({ width, height, fit: 'cover' }).blur(BAND_BLUR_SIGMA).modulate({ brightness: BAND_BRIGHTNESS })
    return { frame: await jpeg(bands.composite([{ input: picture, gravity: 'centre' }])), padded: true }
  }

  /** Stores the film, replacing an earlier attempt only when this one is better. */
  private async store(row: VisualiseVideo, video: Buffer, check: VideoCheck): Promise<StoredFilm> {
    const previous = readStoredCheck(row)
    if (row.url && row.key && !this.better(check, previous)) {
      // The retry came back worse: keep the film already in the bucket.
      const facts = readMp4(video)
      return { url: row.url, key: row.key, bytes: row.bytes ?? video.length, width: row.width, height: row.height ?? facts.height, durationMs: row.durationMs }
    }
    await this.prisma.visualiseVideo.update({ where: { id: row.id }, data: { status: 'saving', updatedAt: new Date() } })
    const stored = await this.storage.store('visualise', row.ownerId, video, 'video/mp4', 'mp4', await this.downloadName(row))
    // The provider's own link expires; the earlier attempt's file does not need to linger.
    if (row.key && row.key !== stored.key) await this.storage.remove(row.key)
    const facts = readMp4(video)
    return { url: stored.url, key: stored.key, bytes: video.length, width: facts.width, height: facts.height, durationMs: facts.durationMs ?? row.durationSeconds * 1000 }
  }

  /**
   * What the file is called when it is saved: the venue, and the day it was
   * filmed. Set on the object at upload, which is what makes the download
   * button a download rather than a tab with a video playing in it.
   */
  private async downloadName(row: VisualiseVideo): Promise<string> {
    const canvas = await this.prisma.visualiseCanvas.findUnique({ where: { id: row.canvasId }, select: { name: true } })
    const slug = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)
    const day = new Date().toISOString().slice(0, 10).replace(/-/g, '')
    return `${slug(canvas?.name ?? '') || 'venue'}-walkthrough-${day}.mp4`
  }

  private async finish(id: string, stored: StoredFilm, check: VideoCheck): Promise<void> {
    const row = await this.prisma.visualiseVideo.findUnique({ where: { id } })
    const keep = this.better(check, readStoredCheck(row)) || !row?.check ? check : readStoredCheck(row) ?? check
    await this.prisma.visualiseVideo.update({
      where: { id },
      data: {
        status: 'ready',
        error: null,
        url: stored.url,
        key: stored.key,
        bytes: stored.bytes,
        width: stored.width,
        height: stored.height,
        durationMs: stored.durationMs,
        check: keep as unknown as Prisma.InputJsonValue,
        completedAt: new Date(),
      },
    })
    this.logger.log(`walkthrough ${id}: ready (${keep.verdict})`)
  }

  private async fail(id: string, error: string): Promise<void> {
    await this.prisma.visualiseVideo.update({ where: { id }, data: { status: 'failed', error, completedAt: new Date(), updatedAt: new Date() } })
  }

  private async beat(id: string): Promise<void> {
    await this.prisma.visualiseVideo.update({ where: { id }, data: { updatedAt: new Date() } })
  }

  /**
   * The provider's charge, into the usage ledger.
   *
   * Recorded when the film arrives rather than when it was asked for, because
   * that is when the gateway says what it cost: `billed_usd` comes back on
   * the finished task. Returns the ledger row, so the film can be charged
   * exactly what its own calls cost.
   */
  private async record(row: VisualiseVideo, costUsd: Prisma.Decimal | null | undefined): Promise<string | null> {
    const request = { model: row.model, prompt: row.finalPrompt ?? row.prompt, durationSeconds: row.durationSeconds, resolution: row.resolution, aspect: row.aspect, audio: row.audio, attempt: row.attempts }
    try {
      const { eventId } = await this.mesh.meterImages({ userId: row.ownerId, feature: 'visualise', purpose: 'video' }, row.model, request, async () => ({
        result: null,
        images: 1,
        costUsd: costUsd ?? null,
      }))
      return eventId ?? null
    } catch (cause) {
      this.logger.warn(`metering ${row.id}: ${message(cause)}`)
      return null
    }
  }

  /**
   * Adds one ledger row's cost to the film it belongs to.
   *
   * Per call, not per window: the first films were priced by summing every
   * video call of the last half hour, so each one carried the bill of the
   * ones before it and the third looked three times its price.
   */
  private async charge(id: string, eventId: string | null): Promise<void> {
    if (!eventId) return
    try {
      const event = await this.prisma.aiUsageEvent.findUnique({ where: { id: eventId }, select: { costUsd: true, estimatedCostUsd: true } })
      const usd = event?.costUsd ?? event?.estimatedCostUsd
      if (!usd || usd.isZero()) return
      await this.prisma.visualiseVideo.update({ where: { id }, data: { costUsd: { increment: usd } } })
    } catch (cause) {
      this.logger.warn(`cost of walkthrough ${id} could not be read: ${message(cause)}`)
    }
  }

  private async fetch(url: string): Promise<Buffer> {
    if (!this.storage.owns(url)) throw new Error('A walkthrough may only read files this server stored.')
    const response = await fetch(url, { signal: AbortSignal.timeout(30_000) })
    if (!response.ok) throw new Error(`The stored picture could not be read (${response.status}).`)
    return Buffer.from(await response.arrayBuffer())
  }
}

interface StoredFilm {
  readonly url: string
  readonly key: string
  readonly bytes: number
  readonly width: number | null
  readonly height: number | null
  readonly durationMs: number | null
}

function readStoredCheck(row: { readonly check: Prisma.JsonValue } | null | undefined): VideoCheck | null {
  const value = row?.check
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const verdict = (value as Record<string, unknown>).verdict
  if (verdict !== 'pass' && verdict !== 'drift' && verdict !== 'fail' && verdict !== 'unchecked') return null
  const record = value as Record<string, unknown>
  return {
    verdict,
    score: typeof record.score === 'number' ? record.score : null,
    notes: Array.isArray(record.notes) ? record.notes.filter((note): note is string => typeof note === 'string') : [],
    method: record.method === 'video' || record.method === 'frames' ? record.method : 'none',
  }
}

function message(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}
