import { Injectable } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Prisma } from '@prisma/client'
import type { VideoCapabilities, VideoSettings } from '@venue/shared'
import { VIDEO_ASPECTS, VIDEO_RESOLUTIONS } from '@venue/shared'
import { isRecord, readString } from '../common/json'
import type { VideoPollResult, VideoRenderInput, VideoRenderer } from './video-renderer'

/**
 * Replicate, for a deployment that wants a model the gateway does not route.
 *
 * The same two requests and a poll as the image renderer beside it, and the
 * same rule: the version must be an *image-to-video* model, conditioned on
 * the first frame. Replicate names that input differently per model, so the
 * field is configurable — `REPLICATE_VISUALISE_VIDEO_IMAGE_FIELD`, default
 * `image` — rather than guessed and silently dropped.
 *
 * Priced from `REPLICATE_VISUALISE_VIDEO_USD_PER_SECOND`, because Replicate
 * publishes no price list this process can read. Unset, the cost is null and
 * the estimate says so rather than inventing a number.
 */
const CREATE_TIMEOUT_MS = 60_000
const POLL_TIMEOUT_MS = 30_000
const FETCH_TIMEOUT_MS = 180_000

@Injectable()
export class ReplicateVideoRenderer implements VideoRenderer {
  readonly name = 'replicate'
  readonly model: string
  private readonly token: string | null
  private readonly imageField: string
  private readonly perSecond: Prisma.Decimal | null
  private readonly durations: readonly number[]

  constructor(config: ConfigService) {
    this.token = config.get<string>('REPLICATE_API_TOKEN')?.trim() || null
    this.model = config.get<string>('REPLICATE_VISUALISE_VIDEO_MODEL')?.trim() || ''
    this.imageField = config.get<string>('REPLICATE_VISUALISE_VIDEO_IMAGE_FIELD')?.trim() || 'image'
    const price = config.get<string>('REPLICATE_VISUALISE_VIDEO_USD_PER_SECOND')?.trim()
    this.perSecond = price && Number.isFinite(Number(price)) ? new Prisma.Decimal(price) : null
    const durations = (config.get<string>('REPLICATE_VISUALISE_VIDEO_DURATIONS')?.trim() || '5,10')
      .split(',')
      .map((part) => Number(part.trim()))
      .filter((seconds) => Number.isInteger(seconds) && seconds > 0)
      .sort((a, b) => a - b)
    this.durations = durations.length > 0 ? durations : [5]
  }

  get configured(): boolean {
    return this.token !== null && this.model !== ''
  }

  get reason(): string | null {
    if (!this.token) return 'REPLICATE_API_TOKEN is missing'
    if (!this.model) return 'REPLICATE_VISUALISE_VIDEO_MODEL is missing'
    return null
  }

  capabilities(): VideoCapabilities {
    return {
      configured: this.configured,
      reason: this.reason,
      provider: this.name,
      model: this.model,
      durations: this.durations,
      resolutions: VIDEO_RESOLUTIONS,
      aspects: VIDEO_ASPECTS,
      // Replicate publishes no capability list this process can read, so the
      // modal offers only what every image-to-video model there does.
      audio: false,
    }
  }

  pricePerSecond(_settings: Pick<VideoSettings, 'resolution' | 'audio'>): Prisma.Decimal | null {
    return this.perSecond
  }

  async start(input: VideoRenderInput): Promise<{ readonly jobId: string }> {
    if (!this.token || !this.model) throw new Error(this.reason ?? 'Replicate is not configured.')
    const response = await fetch('https://api.replicate.com/v1/predictions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        version: this.model,
        input: {
          prompt: input.negative ? `${input.prompt}\n\nAvoid: ${input.negative}` : input.prompt,
          [this.imageField]: `data:image/jpeg;base64,${input.firstFrame.toString('base64')}`,
          duration: input.durationSeconds,
          aspect_ratio: input.aspect,
          ...(input.seed === undefined ? {} : { seed: input.seed }),
        },
      }),
      signal: AbortSignal.timeout(CREATE_TIMEOUT_MS),
    })
    const body = (await response.json()) as unknown
    if (!response.ok || !isRecord(body)) throw new Error(`Replicate refused the request (${response.status}).`)
    const id = readString(body, 'id')
    if (!id) throw new Error('Replicate accepted the request but returned no prediction id.')
    return { jobId: id }
  }

  async poll(jobId: string): Promise<VideoPollResult> {
    if (!this.token) throw new Error('REPLICATE_API_TOKEN is missing.')
    const response = await fetch(`https://api.replicate.com/v1/predictions/${encodeURIComponent(jobId)}`, {
      headers: { Authorization: `Bearer ${this.token}` },
      signal: AbortSignal.timeout(POLL_TIMEOUT_MS),
    })
    const body = (await response.json()) as unknown
    if (!response.ok || !isRecord(body)) return { state: 'failed', error: `Replicate could not be reached (${response.status}).` }
    const status = readString(body, 'status')
    if (status === 'failed' || status === 'canceled') return { state: 'failed', error: readString(body, 'error') ?? `Replicate reported "${status}".` }
    if (status !== 'succeeded') return { state: 'running' }
    const url = typeof body.output === 'string' ? body.output : Array.isArray(body.output) ? body.output.find((entry): entry is string => typeof entry === 'string') : null
    if (!url) return { state: 'failed', error: 'Replicate finished without returning a video.' }
    return { state: 'done', video: () => this.download(url), costUsd: null }
  }

  private async download(url: string): Promise<Buffer> {
    const response = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
    if (!response.ok) throw new Error(`The finished video could not be downloaded (${response.status}).`)
    return Buffer.from(await response.arrayBuffer())
  }
}
