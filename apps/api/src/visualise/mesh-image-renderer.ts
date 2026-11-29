import { Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Prisma } from '@prisma/client'
import { isRecord, readString } from '../common/json'
import { DEFAULT_MESH_BASE_URL } from '../mesh/mesh-usage.client'
import { MeshService } from '../mesh/mesh.service'
import { MAX_REFERENCES, cropToAspect, shrinkReference, snapAspect } from './render-images'
import type { ImageRenderer, RenderInput, RenderReference, RenderResult } from './renderer'

/**
 * Gemini 3.1 Flash Image: takes the board and the board's pieces beside the
 * venue, sets its own output shape, and keeps the room where it was, at
 * about seven cents a look at 1K. `google/gemini-3-pro-image` is the premium
 * tier at twice the price; `google/gemini-2.5-flash-image` is the cheaper
 * legacy model this feature started on, and still works for a single-picture
 * edit.
 */
const DEFAULT_RENDER_MODEL = 'google/gemini-3.1-flash-image'
/** The gateway's request version this renderer was written and tested against; pinned so a new default cannot change the route under it. */
export const MESH_API_VERSION = '2026-09'
/** An image render is slow; the gateway also polls the provider behind it. */
const TIMEOUT_MS = 180_000

/**
 * The gateway's image-edit route, as its own documentation and its 422s
 * describe it (developers.meshapi.ai/api/images/edit-an-image):
 *
 *   - `POST /images/edits`, JSON, images as data URLs: `image` (the picture
 *     being edited), optional `reference_images` (a list), `operation`,
 *     `aspect_ratio`, `n`, `seed`, `response_format`. Remote URLs are
 *     refused; the gateway does not fetch.
 *   - `operation` is one of edit, inpaint, mix, outpaint, reframe,
 *     remove_background, upscale, each gated by the model's own flags. Two
 *     of them take several pictures for a Gemini image model, and both were
 *     tried on a real venue with the board's pages as references: the
 *     default `edit` kept the colonnades where they were; `mix` ("2–4
 *     sources composed into one") moved one of them. So the default it is,
 *     with `reference_images` beside the venue.
 *   - `/images/generations` also publishes `image: string[]`, and refused a
 *     real two-picture request from a Gemini model with "Request contains an
 *     invalid argument". It is not used.
 *
 * The venue is `image` — the picture being edited, which is also what the
 * output's frame follows — and the board's pages and pieces are
 * `reference_images`, up to twelve: the default edit took that many on a
 * real board and gave the densest, most faithful look of the probe, where
 * the chat route with the venue last lost the colonnade. One picture per
 * request, in parallel: the models make one candidate per call, and each
 * look gets its own seed. Whatever comes back is cropped to the venue's
 * exact ratio before it is stored.
 *
 * Priced from the same `/models` list the meter reads token prices from,
 * which carries `image_output_usd_per_image_1k` for these models — so the
 * number the button shows is the number the row records.
 */
@Injectable()
export class MeshImageRenderer implements ImageRenderer {
  readonly name = 'mesh'
  readonly model: string
  private readonly logger = new Logger(MeshImageRenderer.name)
  private readonly apiKey: string | null
  private readonly baseUrl: string

  constructor(
    config: ConfigService,
    private readonly mesh: MeshService,
  ) {
    this.apiKey = config.get<string>('MESH_API_KEY')?.trim() || null
    this.baseUrl = (config.get<string>('MESH_BASE_URL')?.trim() || DEFAULT_MESH_BASE_URL).replace(/\/+$/, '')
    this.model = config.get<string>('MESH_VISUALISE_RENDER_MODEL')?.trim() || DEFAULT_RENDER_MODEL
  }

  get configured(): boolean {
    return this.apiKey !== null
  }

  get reason(): string | null {
    return this.apiKey ? null : 'MESH_API_KEY is missing'
  }

  pricePerImage(): Prisma.Decimal | null {
    return this.mesh.imagePrice(this.model)
  }

  async render(input: RenderInput): Promise<RenderResult> {
    if (!this.apiKey) throw new Error('MESH_API_KEY is missing.')
    const references = capReferences(input.references)
    if (references.length < input.references.length) {
      this.logger.warn(`the gateway composes at most ${MAX_REFERENCES} reference pictures; ${input.references.length - references.length} dropped`)
    }
    const referenceUrls = (await Promise.all(references.map((reference) => shrinkReference(reference.image)))).map(dataUrl)
    const venue = dataUrl(input.venue)
    const aspect = snapAspect(input.aspect)
    const prompt = input.negative ? `${input.prompt}\n\nAvoid: ${input.negative}` : input.prompt
    const answers = await Promise.all(
      Array.from({ length: input.count }, async (_, index) => {
        const seed = input.seed === undefined ? undefined : input.seed + index
        const body = {
          model: this.model,
          image: venue,
          ...(referenceUrls.length > 0 ? { reference_images: referenceUrls } : {}),
          prompt,
          n: 1,
          aspect_ratio: aspect,
          response_format: 'b64_json',
          ...(seed === undefined ? {} : { seed }),
        }
        const response = await fetch(`${this.baseUrl}/images/edits`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json', 'X-Mesh-Version': MESH_API_VERSION },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        })
        const text = await response.text()
        if (!response.ok) {
          throw new Error(`The image model refused the render (${response.status}): ${text.slice(0, 300)}`)
        }
        let parsed: unknown
        try {
          parsed = JSON.parse(text) as unknown
        } catch {
          throw new Error('The image model answered with something that was not JSON.')
        }
        return { entries: readImages(parsed), seed }
      }),
    )
    const out = (
      await Promise.all(
        answers.flatMap(({ entries, seed }) =>
          entries.map(async (entry) => ({
            // Whatever shape the model chose, the look is cut back to the venue's own — never letterboxed.
            buffer: await cropToAspect(await entry.fetch(), input.aspect),
            seed: entry.seed ?? seed ?? null,
          })),
        ),
      )
    ).slice(0, input.count)
    if (out.length === 0) throw new Error('The image model returned no images.')
    const price = this.pricePerImage()
    if (price === null) this.logger.warn(`${this.model} has no per-image price on the list; the render row waits for Mesh's figure`)
    return {
      images: out,
      costUsd: price === null ? null : price.mul(out.length),
      provider: this.name,
      model: this.model,
    }
  }
}

/** The first twelve, in the order the worker ranked them: the board's pages first, then the pieces that carry the look. */
export function capReferences(references: readonly RenderReference[]): RenderReference[] {
  return references.slice(0, MAX_REFERENCES)
}

function dataUrl(image: Buffer): string {
  return `data:image/jpeg;base64,${image.toString('base64')}`
}

interface AnswerImage {
  readonly seed: number | null
  fetch(): Promise<Buffer>
}

/**
 * The pictures in an answer, in either shape the route uses: `b64_json` when
 * asked for, a `url` when the provider behind the gateway only hands out
 * links. The `data` list is OpenAI's; a bare list is tolerated.
 */
function readImages(answer: unknown): AnswerImage[] {
  const list = isRecord(answer) && Array.isArray(answer.data) ? answer.data : Array.isArray(answer) ? answer : []
  const out: AnswerImage[] = []
  for (const entry of list) {
    if (!isRecord(entry)) continue
    const b64 = readString(entry, 'b64_json')
    const url = readString(entry, 'url')
    const seedRaw = entry.seed
    const seed = typeof seedRaw === 'number' && Number.isInteger(seedRaw) ? seedRaw : null
    if (b64) out.push({ seed, fetch: async () => Buffer.from(b64, 'base64') })
    else if (url) {
      out.push({
        seed,
        fetch: async () => {
          const got = await fetch(url, { signal: AbortSignal.timeout(60_000) })
          if (!got.ok) throw new Error(`A rendered image could not be fetched (${got.status}).`)
          return Buffer.from(await got.arrayBuffer())
        },
      })
    }
  }
  return out
}
