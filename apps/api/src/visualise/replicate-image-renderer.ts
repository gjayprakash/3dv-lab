import { Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Prisma } from '@prisma/client'
import { cropToAspect } from './render-images'
import type { ImageRenderer, RenderInput, RenderResult } from './renderer'

/** A render on a hosted GPU is a minute or two; this is the point at which it is not coming. */
const REMOTE_TIMEOUT_MS = 240_000
const REMOTE_POLL_MS = 2000

/**
 * Replicate, over its plain HTTP API — the same two requests and a poll as
 * the mood board scanner's matte, for the same reason: a dependency whose
 * only job is to wrap two requests is a dependency to keep updated for
 * nothing.
 *
 * The model version comes from the environment and must be an *editing*
 * model conditioned on the input image (FLUX Kontext or the like), not a
 * text-to-image one, or the venue is invented rather than dressed. One
 * prediction per requested image, because most of these models return one.
 *
 * Priced from a small table by env: Replicate does not publish a price list
 * this process can read, and a row at nothing is worse than a row at a stated
 * guess. `REPLICATE_VISUALISE_USD_PER_IMAGE` sets it; unset, the cost is null
 * and the estimate says so.
 *
 * Single-picture only: the Kontext-style models this is written for take one
 * `input_image`. Reference pictures are not sent, and a render that was given
 * some says so in the log rather than quietly painting from words alone.
 */
@Injectable()
export class ReplicateImageRenderer implements ImageRenderer {
  readonly name = 'replicate'
  readonly model: string
  private readonly logger = new Logger(ReplicateImageRenderer.name)
  private readonly token: string | null
  private readonly price: Prisma.Decimal | null

  constructor(config: ConfigService) {
    this.token = config.get<string>('REPLICATE_API_TOKEN')?.trim() || null
    this.model = config.get<string>('REPLICATE_VISUALISE_MODEL')?.trim() || ''
    const price = config.get<string>('REPLICATE_VISUALISE_USD_PER_IMAGE')?.trim()
    this.price = price && Number.isFinite(Number(price)) ? new Prisma.Decimal(price) : null
  }

  get configured(): boolean {
    return this.token !== null && this.model !== ''
  }

  get reason(): string | null {
    if (!this.token) return 'REPLICATE_API_TOKEN is missing'
    if (!this.model) return 'REPLICATE_VISUALISE_MODEL is missing'
    return null
  }

  pricePerImage(): Prisma.Decimal | null {
    return this.price
  }

  async render(input: RenderInput): Promise<RenderResult> {
    if (!this.token || !this.model) throw new Error(this.reason ?? 'Replicate is not configured.')
    if (input.references.length > 0) {
      this.logger.warn(`${this.model} on Replicate takes the venue alone; ${input.references.length} reference picture(s) were not sent`)
    }
    const headers = { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' }
    const images = await Promise.all(
      Array.from({ length: input.count }, async (_, index) => {
        const seed = input.seed === undefined ? null : input.seed + index
        const rendered = await this.predict(headers, {
          prompt: input.prompt,
          input_image: `data:image/jpeg;base64,${input.venue.toString('base64')}`,
          ...(input.negative ? { negative_prompt: input.negative } : {}),
          ...(seed === null ? {} : { seed }),
          output_format: 'jpg',
        })
        return { buffer: await cropToAspect(rendered, input.aspect), seed }
      }),
    )
    return {
      images,
      costUsd: this.price === null ? null : this.price.mul(images.length),
      provider: this.name,
      model: this.model,
    }
  }

  private async predict(headers: Record<string, string>, input: Record<string, unknown>): Promise<Buffer> {
    const created = await fetch('https://api.replicate.com/v1/predictions', {
      method: 'POST',
      headers,
      body: JSON.stringify({ version: this.model, input }),
    })
    if (!created.ok) throw new Error(`Replicate refused the render (${created.status}): ${(await created.text()).slice(0, 200)}`)

    let prediction = (await created.json()) as ReplicatePrediction
    const deadline = Date.now() + REMOTE_TIMEOUT_MS
    while (prediction.status === 'starting' || prediction.status === 'processing') {
      if (Date.now() > deadline) throw new Error('The image model did not answer in time.')
      await new Promise((resolve) => setTimeout(resolve, REMOTE_POLL_MS))
      const polled = await fetch(`https://api.replicate.com/v1/predictions/${prediction.id}`, { headers })
      if (!polled.ok) throw new Error(`Replicate stopped answering (${polled.status}).`)
      prediction = (await polled.json()) as ReplicatePrediction
    }
    if (prediction.status !== 'succeeded') throw new Error(`The image model failed: ${prediction.error ?? prediction.status}`)

    const url = Array.isArray(prediction.output) ? prediction.output[0] : prediction.output
    if (typeof url !== 'string') throw new Error('The image model returned no image.')
    const image = await fetch(url)
    if (!image.ok) throw new Error(`The rendered image could not be fetched (${image.status}).`)
    return Buffer.from(await image.arrayBuffer())
  }
}

interface ReplicatePrediction {
  readonly id: string
  readonly status: 'starting' | 'processing' | 'succeeded' | 'failed' | 'canceled'
  readonly output?: string | string[]
  readonly error?: string
}
