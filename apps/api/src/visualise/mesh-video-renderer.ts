import { Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Prisma } from '@prisma/client'
import type { VideoCapabilities, VideoResolution, VideoSettings } from '@venue/shared'
import { VIDEO_ASPECTS, VIDEO_RESOLUTIONS } from '@venue/shared'
import { isRecord, readNumber, readString } from '../common/json'
import { DEFAULT_MESH_BASE_URL } from '../mesh/mesh-usage.client'
import { MeshService } from '../mesh/mesh.service'
import type { VideoPollResult, VideoRenderInput, VideoRenderer } from './video-renderer'

/**
 * The gateway's video route.
 *
 * `POST /video/generations` starts a task and answers immediately with an id;
 * `GET /video/generations/{id}` is polled until it carries a `video_url`.
 * Unlike the image route, this one is published in the gateway's OpenAPI
 * document, so the shape below was read rather than guessed — but the fields
 * that matter most were not in it, and were learnt the same way the image
 * renderer learnt its schema, by sending deliberately invalid bodies and
 * reading the errors:
 *
 *   - A content item's `type` is `text` or `image_url`; an unknown type is
 *     treated as a prompt ("content item of type 'prompt' must have non-blank
 *     text").
 *   - A picture's `role` says what it is *for*, and the accepted set came
 *     back in a 422: `first_frame`, `last_frame`, `reference_image`,
 *     `reference_video`, `scene_image`, `source_video`, `reference_audio`,
 *     `background_audio`, `reference_document`. The look is pinned as the
 *     first frame; nothing else is sent. Reference pictures were tried — the
 *     bare room and a sibling look — and were the likeliest reason the first
 *     films showed the decoration arriving piece by piece: a model given the
 *     undressed room beside the dressed one films the difference.
 *   - Pictures travel as base64 data URLs ("File is not in a valid base64
 *     format" for anything else).
 *
 * Tested against `X-Mesh-Version: 2026-09` (the gateway also publishes
 * 2026-08). `duration` is validated by the gateway at ≤ 300 seconds; every
 * other per-model limit is the provider's, and the answer reports anything it
 * could not honour in `unsupported_params` and `dropped_parameters`, which
 * are logged rather than silently accepted. Kling 3.0 omni reports
 * `movement_amplitude` and `camera_fixed` there, so neither is sent: the
 * camera is directed in words, which it does read.
 *
 * Probed with unreadable pictures so nothing was filmed: `kling/kling-3.0-omni`
 * takes a first frame together with `duration`, `resolution` and `ratio` as
 * sent here, for any whole number of seconds from 3 to 15. A dozen other
 * models take the picture but not one of the settings (no `resolution`, no
 * `aspect_ratio`, or only '6s'/'8s' lengths) and would need their own
 * parameter table; `kling/kling-v3.0-pro` at $0.095 a clip is the one worth
 * that work if cost ever matters more.
 */
const DEFAULT_VIDEO_MODEL = 'kling/kling-3.0-omni'
/** The request version this renderer was written and tested against. */
const MESH_VIDEO_API_VERSION = '2026-09'
/** Starting a task is quick; it is the polling that takes minutes. */
const START_TIMEOUT_MS = 120_000
const POLL_TIMEOUT_MS = 30_000
/** Downloading the finished film, which is tens of megabytes. */
const FETCH_TIMEOUT_MS = 180_000

/**
 * How long a clip each model will make, in seconds, shortest first.
 *
 * Not on the model list, but the gateway names every length a model takes
 * when refused one it does not ("generates videos of 3, 4, 5 … 15 seconds;
 * 30 is not available"), and a refusal films nothing and bills nothing. So
 * this table was read off those answers rather than guessed. Kling 3.0 omni
 * takes any whole number from 3 to 15; the three offered are the ones a
 * person would pick. Nothing on the gateway makes a single shot longer than
 * twenty seconds, and that is LTX-2 at 1080p and up.
 */
const DURATIONS: readonly (readonly [RegExp, readonly number[]])[] = [
  [/^kling\/kling-3\.0-omni$/, [5, 10, 15]],
  [/^kling\/kling-v3\.0-pro$/, [5, 10, 15]],
  [/^kling\/kling-video-o1$/, [5, 10]],
  [/^kling\/|^klingai\//, [5, 10]],
  [/^x-ai\/grok-imagine-1\.5/, [5, 10, 15]],
  [/^wan-ai\/wan2\.6-flash-i2v$/, [5, 10, 15]],
  [/^lightricks\//, [6, 8, 10, 12, 14, 16, 18, 20]],
  [/^google\/gemini-omni-flash-video$/, [4, 6, 8, 10]],
  [/^google\/veo/, [4, 6, 8]],
  [/^runwayml\//, [5, 10]],
  [/^pixverse\//, [5, 8]],
  [/seedance/, [5, 10]],
  [/^alibaba\/wan|^wan-ai\//, [5, 10]],
  [/^minimax\//, [6, 10]],
]
const DEFAULT_DURATIONS: readonly number[] = [5]

@Injectable()
export class MeshVideoRenderer implements VideoRenderer {
  readonly name = 'mesh'
  readonly model: string
  private readonly logger = new Logger(MeshVideoRenderer.name)
  private readonly apiKey: string | null
  private readonly baseUrl: string

  constructor(
    config: ConfigService,
    private readonly mesh: MeshService,
  ) {
    this.apiKey = config.get<string>('MESH_API_KEY')?.trim() || null
    this.baseUrl = (config.get<string>('MESH_BASE_URL')?.trim() || DEFAULT_MESH_BASE_URL).replace(/\/+$/, '')
    this.model = config.get<string>('MESH_VISUALISE_VIDEO_MODEL')?.trim() || DEFAULT_VIDEO_MODEL
  }

  get configured(): boolean {
    return this.reason === null
  }

  get reason(): string | null {
    if (!this.apiKey) return 'MESH_API_KEY is missing'
    // In the seconds before the gateway's list arrives nothing is known about
    // any model, which is not the same as knowing the model is wrong.
    if (!this.mesh.priceListLoaded) return null
    const listed = this.mesh.videoModel(this.model)
    if (!listed) return `${this.model} is not on the gateway's model list, or it makes no video`
    // A model that cannot be given the look would invent a different room, which is the one thing this feature may not do.
    if (!listed.firstFrame) return `${this.model} cannot start from a picture, so it would film a different venue`
    return null
  }

  /**
   * What this model will take, from the gateway's own list.
   *
   * Everything except the lengths is read rather than assumed. Before the
   * list has arrived the answer is the cautious one — one resolution —
   * because claiming a capability that turns out not to exist means a film
   * the provider then refuses.
   */
  capabilities(): VideoCapabilities {
    const listed = this.mesh.videoModel(this.model)
    // A model priced per clip has no per-resolution figures; one priced per
    // resolution names the ones it makes.
    const resolutions = listed
      ? listed.byResolution.size > 0
        ? (['720p', '1080p'] as const).filter((entry) => listed.byResolution.has(entry))
        : VIDEO_RESOLUTIONS
      : (['720p'] as readonly VideoResolution[])
    return {
      configured: this.configured,
      reason: this.reason,
      provider: this.name,
      model: this.model,
      durations: DURATIONS.find(([pattern]) => pattern.test(this.model))?.[1] ?? DEFAULT_DURATIONS,
      resolutions: resolutions.length > 0 ? resolutions : (['720p'] as readonly VideoResolution[]),
      aspects: VIDEO_ASPECTS,
      audio: listed?.audio === true || (listed?.withAudioByResolution.size ?? 0) > 0,
    }
  }

  pricePerSecond(settings: Pick<VideoSettings, 'resolution' | 'audio'>): Prisma.Decimal | null {
    const price = this.mesh.videoPrice(this.model, settings.resolution, settings.audio)
    // A model billed per clip has no per-second price; the caller asks for the whole clip instead.
    return price?.unit === 'per_second' ? price.usd : null
  }

  /** What one clip costs, whichever way the model is billed. */
  priceForClip(settings: Pick<VideoSettings, 'resolution' | 'audio'> & { readonly durationSeconds: number }): Prisma.Decimal | null {
    const price = this.mesh.videoPrice(this.model, settings.resolution, settings.audio)
    if (!price) return null
    return price.unit === 'per_second' ? price.usd.mul(settings.durationSeconds) : price.usd
  }

  async start(input: VideoRenderInput): Promise<{ readonly jobId: string }> {
    if (!this.apiKey) throw new Error('MESH_API_KEY is missing.')
    const listed = this.mesh.videoModel(this.model)
    const prompt = { type: 'text', text: listed?.negativePrompt || !input.negative ? input.prompt : `${input.prompt}\n\nAvoid: ${input.negative}` }
    const firstFrame = { type: 'image_url', image_url: { url: dataUrl(input.firstFrame) }, role: 'first_frame' }
    const body: Record<string, unknown> = {
      model: this.model,
      content: [prompt, firstFrame],
      duration: input.durationSeconds,
      resolution: input.resolution,
      ratio: input.aspect,
      generate_audio: input.audio,
      ...(listed?.negativePrompt && input.negative ? { negative_prompt: input.negative } : {}),
      ...(input.seed === undefined ? {} : { seed: input.seed }),
    }

    const answer = await this.call('POST', '/video/generations', body, START_TIMEOUT_MS)
    const id = readString(answer, 'id')
    if (!id) throw new Error('The video service accepted the request but returned no job id.')
    const dropped = [...(asArray(answer.unsupported_params) ?? []), ...(asArray(answer.dropped_parameters) ?? [])]
    if (dropped.length > 0) this.logger.warn(`${this.model} ignored ${dropped.join(', ')}`)
    return { jobId: id }
  }

  async poll(jobId: string): Promise<VideoPollResult> {
    if (!this.apiKey) throw new Error('MESH_API_KEY is missing.')
    const answer = await this.call('GET', `/video/generations/${encodeURIComponent(jobId)}`, undefined, POLL_TIMEOUT_MS)
    const status = (readString(answer, 'status') ?? '').toLowerCase()
    const billed = readNumber(answer, 'billed_usd')
    const costUsd = billed === null ? null : new Prisma.Decimal(billed)
    const content = isRecord(answer.content) ? answer.content : null
    const url = content ? readString(content, 'video_url') : null

    if (/fail|error|cancel|reject/.test(status)) {
      const error = isRecord(answer.error) ? readString(answer.error, 'message') : null
      return { state: 'failed', error: error ?? `The video service reported "${status || 'failed'}".`, costUsd }
    }
    // A film is done when there is a film: some providers say "succeeded",
    // others "completed", and at least one says nothing useful at all.
    if (url) return { state: 'done', video: () => this.download(url), costUsd }
    if (/succeed|complete|done|ready/.test(status)) {
      return { state: 'failed', error: 'The video service finished without returning a video.', costUsd }
    }
    return { state: 'running', costUsd }
  }

  private async download(url: string): Promise<Buffer> {
    const response = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
    if (!response.ok) throw new Error(`The finished video could not be downloaded (${response.status}).`)
    return Buffer.from(await response.arrayBuffer())
  }

  private async call(method: 'GET' | 'POST', path: string, body: unknown, timeoutMs: number): Promise<Record<string, unknown>> {
    const response = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.apiKey ?? ''}`,
        Accept: 'application/json',
        'X-Mesh-Version': MESH_VIDEO_API_VERSION,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(timeoutMs),
    })
    const text = await response.text()
    let parsed: unknown = null
    try {
      parsed = text ? JSON.parse(text) : null
    } catch {
      parsed = null
    }
    if (!response.ok) {
      const message = isRecord(parsed) && isRecord(parsed.error) ? readString(parsed.error, 'message') : null
      throw new Error(`The video service refused the request (${response.status})${message ? `: ${message}` : ''}`)
    }
    if (!isRecord(parsed)) throw new Error('The video service returned something that was not an answer.')
    return parsed
  }
}

function dataUrl(image: Buffer): string {
  return `data:image/jpeg;base64,${image.toString('base64')}`
}

/** The gateway's list of what it dropped: plain names, or records naming the parameter and why. */
function asArray(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length === 0) return null
  return value.map((entry) => (typeof entry === 'string' ? entry : JSON.stringify(entry)))
}
