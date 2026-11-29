import { Injectable, Logger, type OnModuleInit } from '@nestjs/common'
import { Interval } from '@nestjs/schedule'
import { Prisma } from '@prisma/client'
import { isRecord, readBool, readDecimalString, readRecord, readString } from '../common/json'
import { MeshUsageClient } from './mesh-usage.client'

const REFRESH_MS = 60 * 60 * 1000
const PER_MILLION = new Prisma.Decimal(1_000_000)

interface ModelPrice {
  readonly promptUsdPer1m: Prisma.Decimal
  readonly completionUsdPer1m: Prisma.Decimal
  /**
   * What one generated image costs, for the models billed that way. Null for
   * a text model. Kept beside the token prices rather than in a table of its
   * own because it comes from the same `/models` answer and goes stale at the
   * same rate.
   */
  readonly imageOutputUsd: Prisma.Decimal | null
  /** What a video costs, when the model makes videos. */
  readonly video: VideoModel | null
}

/**
 * What the list says about a model that makes video: what it costs, and what
 * it will take as input.
 *
 * Both halves come from the same entry and are wanted together — a renderer
 * choosing what to send needs to know the model takes a first frame, and the
 * button above it needs the price — so they are read once, here, rather than
 * fetching the list twice.
 *
 * Price is looked up by what is being asked for rather than flattened to one
 * number: some models are billed by the second and some by the finished clip,
 * and several charge more for sound or for a bigger frame.
 */
export interface VideoModel {
  readonly unit: 'per_second' | 'per_video'
  /** The fallback when the list prices the model but not this exact resolution. */
  readonly base: Prisma.Decimal | null
  readonly byResolution: ReadonlyMap<string, Prisma.Decimal>
  readonly withAudioByResolution: ReadonlyMap<string, Prisma.Decimal>
  /** Takes the picture the film starts from. Without this the model invents a room, and is no use here. */
  readonly firstFrame: boolean
  /** Holds extra pictures for consistency. */
  readonly referenceImage: boolean
  readonly lastFrame: boolean
  readonly negativePrompt: boolean
  readonly audio: boolean
}

/** The prices a call was estimated at, kept on its row so the figure can be explained later. */
export interface PricingSnapshot {
  readonly promptUsdPer1m: string
  readonly completionUsdPer1m: string
}

export interface CostEstimate {
  /** Null when the model is not on the price list; the row then waits for Mesh's figure. */
  readonly usd: Prisma.Decimal | null
  readonly snapshot: PricingSnapshot | null
}

/**
 * Mesh's price list, refreshed hourly, for estimating a call's cost the moment
 * it returns. Mesh's own figure arrives seconds to minutes later and replaces
 * the estimate; until then the receipt says "≈". A missing model gives null,
 * never a guess and never a throw — pricing must not be able to fail a call.
 */
@Injectable()
export class MeshPricingService implements OnModuleInit {
  private readonly logger = new Logger(MeshPricingService.name)
  private prices = new Map<string, ModelPrice>()

  constructor(private readonly usage: MeshUsageClient) {}

  onModuleInit(): void {
    // Not awaited: boot must not wait on the gateway.
    void this.refresh()
  }

  @Interval(REFRESH_MS)
  async refresh(): Promise<void> {
    if (!this.usage.configured) return
    try {
      const { status, body } = await this.usage.models()
      if (status !== 200) {
        this.logger.warn(`price list: HTTP ${status}`)
        return
      }
      const next = parsePriceList(body)
      if (next.size === 0) {
        this.logger.warn('price list: no priced models in the answer')
        return
      }
      this.prices = next
      this.logger.log(`price list: ${next.size} models`)
    } catch (cause) {
      this.logger.warn(`price list: ${cause instanceof Error ? cause.message : String(cause)}`)
    }
  }

  /**
   * Whether the list has been loaded at least once.
   *
   * The difference between "this model is not on the list" and "there is no
   * list yet" matters to anything that asks what a model can do: the second
   * is the first few seconds after boot, and a feature that judged itself
   * unavailable then would tell the first user of the morning it was off.
   */
  get loaded(): boolean {
    return this.prices.size > 0
  }

  /**
   * The provider's list price for one image from this model, or null when the
   * model is not on the list or is not billed per image. What the visualiser
   * shows before a render and records after one.
   */
  imagePrice(model: string): Prisma.Decimal | null {
    return this.prices.get(model)?.imageOutputUsd ?? null
  }

  /** Everything the list says about a video model, or null when it does not make video. */
  videoModel(model: string): VideoModel | null {
    return this.prices.get(model)?.video ?? null
  }

  /**
   * What a second — or a whole clip — of video costs at these settings.
   *
   * `unit` travels with the number because the caller has to know whether to
   * multiply by the length: a model billed per clip charges the same for four
   * seconds as for eight, and multiplying anyway would overstate the price by
   * a factor of the duration.
   */
  videoPrice(model: string, resolution: string, audio: boolean): { readonly unit: 'per_second' | 'per_video'; readonly usd: Prisma.Decimal } | null {
    const video = this.prices.get(model)?.video
    if (!video) return null
    const key = resolution.toLowerCase()
    const usd = (audio ? video.withAudioByResolution.get(key) : undefined) ?? video.byResolution.get(key) ?? video.base
    return usd ? { unit: video.unit, usd } : null
  }

  estimate(model: string, promptTokens: number | null, completionTokens: number | null): CostEstimate {
    const price = this.prices.get(model)
    if (!price) return { usd: null, snapshot: null }
    const usd = price.promptUsdPer1m
      .mul(promptTokens ?? 0)
      .add(price.completionUsdPer1m.mul(completionTokens ?? 0))
      .div(PER_MILLION)
    return {
      usd,
      snapshot: { promptUsdPer1m: price.promptUsdPer1m.toString(), completionUsdPer1m: price.completionUsdPer1m.toString() },
    }
  }

  /** For tests and for a deployment that wants a fixed list. */
  setPrices(entries: readonly (readonly [model: string, price: PricingSnapshot & { readonly imageOutputUsd?: string; readonly videoUsdPerSecond?: string }])[]): void {
    this.prices = new Map(
      entries.map(([model, price]) => [
        model,
        {
          promptUsdPer1m: new Prisma.Decimal(price.promptUsdPer1m),
          completionUsdPer1m: new Prisma.Decimal(price.completionUsdPer1m),
          imageOutputUsd: price.imageOutputUsd === undefined ? null : new Prisma.Decimal(price.imageOutputUsd),
          video:
            price.videoUsdPerSecond === undefined
              ? null
              : {
                  unit: 'per_second' as const,
                  base: new Prisma.Decimal(price.videoUsdPerSecond),
                  byResolution: new Map(),
                  withAudioByResolution: new Map(),
                  firstFrame: true,
                  referenceImage: true,
                  lastFrame: false,
                  negativePrompt: true,
                  audio: false,
                },
        },
      ]),
    )
  }
}

/** `/models` in either shape — `{ data: [...] }` or a bare list — with prices at the top level or under `pricing`. */
function parsePriceList(body: unknown): Map<string, ModelPrice> {
  const list = Array.isArray(body) ? body : isRecord(body) && Array.isArray(body.data) ? body.data : []
  const prices = new Map<string, ModelPrice>()
  for (const entry of list) {
    if (!isRecord(entry)) continue
    const id = readString(entry, 'id') ?? readString(entry, 'model') ?? readString(entry, 'name')
    if (!id) continue
    const source = readRecord(entry, 'pricing') ?? entry
    const prompt = readDecimalString(source, 'prompt_usd_per_1m')
    const completion = readDecimalString(source, 'completion_usd_per_1m')
    // An image model is priced per picture, at the 1k size when the flat
    // figure is missing. For a model the list prices per million tokens —
    // Gemini's and OpenAI's image models — the flat "per image" figure is a
    // token artefact ("30.00" for a picture that costs four cents), so the
    // sized figure is the only one to trust, and no figure at all is better
    // than that one.
    const tokenPriced = readString(source, 'pricing_unit') === 'per_1m_tokens'
    const image = tokenPriced
      ? readDecimalString(source, 'image_output_usd_per_image_1k')
      : readDecimalString(source, 'image_output_usd_per_image') ?? readDecimalString(source, 'image_output_usd_per_image_1k')
    // Prices live in the `pricing` block; what a model *takes* is on the entry beside it.
    const video = parseVideoPrice(source, entry)
    if ((prompt === null || completion === null) && image === null && video === null) continue
    prices.set(id, {
      promptUsdPer1m: new Prisma.Decimal(prompt ?? 0),
      completionUsdPer1m: new Prisma.Decimal(completion ?? 0),
      imageOutputUsd: image === null ? null : new Prisma.Decimal(image),
      video,
    })
  }
  return prices
}

/**
 * The video half of one model's pricing block.
 *
 * The list writes a figure per resolution — `video_output_usd_per_unit_720p`
 * — and a second set for clips with sound, with `pricing_unit` saying whether
 * a unit is a second or a whole clip. A model with neither is not a video
 * model as far as this is concerned.
 */
function parseVideoPrice(source: Record<string, unknown>, entry: Record<string, unknown>): VideoModel | null {
  if (readBool(entry, 'supports_video_generation') !== true) return null
  const unit = readString(source, 'pricing_unit')
  if (unit !== 'per_second' && unit !== 'per_video') return null
  const byResolution = new Map<string, Prisma.Decimal>()
  const withAudioByResolution = new Map<string, Prisma.Decimal>()
  for (const [key, value] of Object.entries(source)) {
    const plain = /^video_output_usd_per_unit_(.+)$/.exec(key)
    const withAudio = /^video_output_with_audio_usd_per_unit_(.+)$/.exec(key)
    const target = plain ? byResolution : withAudio ? withAudioByResolution : null
    const resolution = (plain ?? withAudio)?.[1]
    if (!target || !resolution || typeof value !== 'string') continue
    target.set(resolution.toLowerCase(), new Prisma.Decimal(value))
  }
  const base = readDecimalString(source, 'output_usd_per_unit')
  if (base === null && byResolution.size === 0) return null
  return {
    unit,
    base: base === null ? null : new Prisma.Decimal(base),
    byResolution,
    withAudioByResolution,
    firstFrame: readBool(entry, 'supports_video_first_frame') === true,
    referenceImage: readBool(entry, 'supports_video_reference_image') === true,
    lastFrame: readBool(entry, 'supports_video_last_frame') === true,
    negativePrompt: readBool(entry, 'supports_video_negative_prompt') === true,
    audio: readBool(entry, 'supports_generate_audio') === true || Object.keys(source).some((key) => key.startsWith('video_output_with_audio_')),
  }
}
