import { Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import OpenAI from 'openai'
import type { ChatCompletionContentPart } from 'openai/resources/chat/completions'
import sharp from 'sharp'
import type { LookCheck, TimeOfDay } from '@venue/shared'
import { TIMES_OF_DAY } from '@venue/shared'
import { isRecord } from '../common/json'
import type { MeshCallContext } from '../mesh/mesh-call-context'
import { MeshService } from '../mesh/mesh.service'

/**
 * The fidelity gate for a still look: is it the venue, lit as decided, with
 * the board on it.
 *
 * Two halves. The deterministic half costs nothing: the frame is a hard
 * check, and the edge agreement is measured and recorded but does not judge.
 * On the first real board it condemned four night renders whose colonnades
 * stood exactly where they were — a day photo and a night look do not share
 * the same strong edges, and the lawn's texture drowns the walls' lines —
 * and the cost was four retries nobody needed. Two more forms were tried on
 * nine real renders and synthetic controls: the best shift-and-zoom of the
 * venue's edge map onto the look's, and the correlation of the two pictures'
 * long-line profiles (where the vertical and horizontal edges sit, summed
 * down columns and along rows) under the same search. Both read a shifted or
 * zoomed copy of the photo exactly, and neither told a real moved render from
 * a real kept one: a dressed lawn adds more lines than the room has, and a
 * night look keeps a line's place but not its strength. So the judge decides.
 *
 * The judge is the `video-check.ts` pattern: a vision model shown the venue,
 * the look, the board's pieces and the brief's decisions, asked a fixed set
 * of questions and held to strict JSON. It is also shown the venue laid
 * half-transparent over the look: a model asked whether two pictures are "the
 * same room" says yes to a room whose camera rose and tilted, because it is;
 * in the overlay every roof line and pillar of that render stands twice, and
 * that is a question it can answer. Neither half ever throws: a look that
 * could not be judged is `unchecked`, which the canvas shows as exactly that.
 */
const DEFAULT_JUDGE_MODEL = 'google/gemini-3.1-flash-lite'
const JUDGE_MAX_TOKENS = 700
/** Both images are compared at this size; enough to see a pillar move, small enough to be instant. */
const EDGE_SIZE = 512
/** Sobel magnitude above this, on 0–255 greyscale, counts as an edge. */
const EDGE_THRESHOLD = 60
/** An output whose aspect is further than this from the venue's is another picture. */
const FRAME_TOLERANCE = 0.01
/** The overlay shown to the judge is this wide: enough to see a doubled pillar, cheap to send. */
const OVERLAY_WIDTH = 1024

export interface LookInputs {
  readonly venue: Buffer
  readonly output: Buffer
  readonly keep: readonly string[]
  readonly timeOfDay: TimeOfDay
  /** What the photograph's light was, for judging `as-photographed`. */
  readonly photographLighting: string
  readonly mustShow: readonly { readonly label: string; readonly image: Buffer | null }[]
}

const SYSTEM_PROMPT = `You are checking whether a generated picture is still a photograph of one specific real venue, dressed for a wedding as briefed.

You are given: the venue photograph (image 1), the generated look (image 2), the venue photograph laid half-transparent over the look (image 3), and then, when there are any, cut-outs of the pieces from the couple's mood board that the look was supposed to include. You are also told which architecture had to stay, and what time of day the look was meant to be.

Answer only with JSON matching the schema, judging one thing at a time:
- "sameVenue": is the look the same room from the same camera position — walls, pillars, windows, doors, ceiling and floor in the same places, and on the same sides? A look that mirrors the room, so that what stands on the left of the photograph stands on the right of the look, is not the same venue.
- "cameraMoved": in the overlay (image 3), do the building's lines stand twice — a roof edge, a wall top, a pillar, a floor edge or the horizon appearing once from the photograph and once, offset, from the look? When the camera held, every such line of the photograph lies exactly on the look's and the overlay shows one building with decoration ghosted over it; when the camera rose, tilted, zoomed or panned, the same building appears twice, shifted. Decoration in the look that has no counterpart in the photograph is not a doubled line. Answer true when the building's lines double, even slightly.
- "keepMissing": which of the listed architecture items are gone or changed in the look. Empty when all are there.
- "addedArchitecture": walls, windows, doors, pillars or rooms the look invented. Empty when none.
- "timeOfDay": what time of day the look itself shows.
- "lightingMatches": whether that agrees with what was asked for.
- "shown" / "missing": which of the listed mood board pieces are visibly present in the look, judged against their cut-outs — the same kind of piece in the same shape, material and colour, not just something similar — and which are not.
- "people" / "text": whether people, or text, captions or logos appear.
- "verdict": "pass" when it is the same venue from a camera that did not move, nothing kept is missing, the lighting matches and at least half the listed pieces are shown; "drift" when it is recognisably the venue but something a person who knows the room would notice has changed — the camera moved, the lighting or the pieces fall short; "fail" when it stopped being that room, or people or text appeared.
- "notes": what went wrong, concretely and briefly — "the left pillar is gone", "the camera rose: the roof lines double in the overlay", "afternoon light where night was asked for", "no lantern anywhere". Empty when nothing did. Never write reassurance.`

const CHECK_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['sameVenue', 'cameraMoved', 'keepMissing', 'addedArchitecture', 'timeOfDay', 'lightingMatches', 'shown', 'missing', 'people', 'text', 'verdict', 'notes'],
  properties: {
    sameVenue: { type: 'boolean' },
    cameraMoved: { type: 'boolean' },
    keepMissing: { type: 'array', items: { type: 'string' } },
    addedArchitecture: { type: 'array', items: { type: 'string' } },
    timeOfDay: { type: 'string', enum: ['morning', 'afternoon', 'golden-hour', 'dusk', 'night'] },
    lightingMatches: { type: 'boolean' },
    shown: { type: 'array', items: { type: 'string' } },
    missing: { type: 'array', items: { type: 'string' } },
    people: { type: 'boolean' },
    text: { type: 'boolean' },
    verdict: { type: 'string', enum: ['pass', 'drift', 'fail'] },
    notes: { type: 'array', items: { type: 'string' } },
  },
}

@Injectable()
export class LookJudge {
  private readonly logger = new Logger(LookJudge.name)
  readonly model: string

  constructor(
    private readonly mesh: MeshService,
    config: ConfigService,
  ) {
    this.model = config.get<string>('MESH_VISION_MODEL')?.trim() || DEFAULT_JUDGE_MODEL
  }

  /**
   * The whole gate: frame, edges, then the judge. Returns the verdict and
   * the ledger row of the judge's call, so the run can be billed for it.
   */
  async check(ctx: Omit<MeshCallContext, 'purpose'>, input: LookInputs): Promise<{ readonly check: LookCheck; readonly eventId: string | null }> {
    const measured = await measure(input.venue, input.output).catch((cause: unknown) => {
      this.logger.warn(`look check: measuring failed: ${message(cause)}`)
      return null
    })
    const frameKept = measured?.frameKept ?? true
    const edgeAgreement = measured?.edgeAgreement ?? null
    const overlaid = await overlay(input.venue, input.output).catch((cause: unknown) => {
      this.logger.warn(`look check: the overlay could not be made: ${message(cause)}`)
      return null
    })
    const judged = await this.judge(ctx, input, overlaid)
    return { check: combine({ frameKept, edgeAgreement, judged: judged.answer }), eventId: judged.eventId }
  }

  private async judge(ctx: Omit<MeshCallContext, 'purpose'>, input: LookInputs, overlaid: Buffer | null): Promise<{ readonly answer: JudgeAnswer | null; readonly eventId: string | null }> {
    const asked = input.timeOfDay === 'as-photographed' ? `the photograph's own time of day and light (${input.photographLighting || 'as photographed'})` : input.timeOfDay
    // Without an overlay the judge is told so and answers the camera question from the two pictures alone, as before.
    const overlayNote = overlaid ? 'image 3: the venue photograph laid half-transparent over the look' : 'image 3: missing — judge "cameraMoved" from images 1 and 2'
    const parts: ChatCompletionContentPart[] = [
      {
        type: 'text',
        text: JSON.stringify({
          keep: input.keep,
          lightingAskedFor: asked,
          mustShow: input.mustShow.map((piece) => piece.label),
          images: ['image 1: the venue photograph', 'image 2: the generated look', overlayNote, ...input.mustShow.filter((piece) => piece.image).map((piece, index) => `image ${index + 4}: the mood board piece "${piece.label}"`)],
        }),
      },
      { type: 'image_url', image_url: { url: dataUrl(input.venue), detail: 'high' } },
      { type: 'image_url', image_url: { url: dataUrl(input.output), detail: 'high' } },
      ...(overlaid ? [{ type: 'image_url' as const, image_url: { url: dataUrl(overlaid), detail: 'high' as const } }] : []),
      ...input.mustShow.filter((piece): piece is { label: string; image: Buffer } => piece.image !== null).map((piece) => ({ type: 'image_url' as const, image_url: { url: dataUrl(piece.image), detail: 'low' as const } })),
    ]
    try {
      const completion = await this.mesh.complete(
        { ...ctx, purpose: 'check' },
        {
          model: this.model,
          messages: [
            { role: 'system', content: SYSTEM_PROMPT },
            { role: 'user', content: parts },
          ],
          temperature: 0,
          max_tokens: JUDGE_MAX_TOKENS,
          response_format: { type: 'json_schema', json_schema: { name: 'look_check', schema: CHECK_SCHEMA } },
        },
      )
      const answer = parseJudge(completion.response.choices[0]?.message.content ?? null)
      if (!answer) this.logger.warn(`${this.model} did not return a usable verdict`)
      return { answer, eventId: completion.eventId }
    } catch (cause) {
      const detail = cause instanceof OpenAI.APIError ? `${cause.status ?? 'no response'}: ${cause.message}` : message(cause)
      this.logger.warn(`look check: ${detail}`)
      return { answer: null, eventId: null }
    }
  }
}

/** The judge's answer, as far as it parses. */
export interface JudgeAnswer {
  readonly sameVenue: boolean
  /** The building's lines stand twice in the overlay: the camera rose, tilted, zoomed or panned. */
  readonly cameraMoved: boolean
  readonly keepMissing: readonly string[]
  readonly addedArchitecture: readonly string[]
  readonly timeOfDay: Exclude<TimeOfDay, 'as-photographed'> | null
  readonly lightingMatches: boolean
  readonly shown: readonly string[]
  readonly missing: readonly string[]
  readonly people: boolean
  readonly text: boolean
  readonly verdict: 'pass' | 'drift' | 'fail'
  readonly notes: readonly string[]
}

/**
 * Trusted only as far as it parses: a verdict that is not one of the three
 * is no verdict, and a list that is not a list of sentences is empty.
 */
export function parseJudge(text: string | null): JudgeAnswer | null {
  if (!text) return null
  const body = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/, '').trim()
  let raw: unknown
  try {
    raw = JSON.parse(body)
  } catch {
    return null
  }
  if (!isRecord(raw)) return null
  const verdict = raw.verdict
  if (verdict !== 'pass' && verdict !== 'drift' && verdict !== 'fail') return null
  const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string' && entry.trim() !== '').map((entry) => entry.trim()) : [])
  const time = typeof raw.timeOfDay === 'string' && TIMES_OF_DAY.includes(raw.timeOfDay as TimeOfDay) && raw.timeOfDay !== 'as-photographed' ? (raw.timeOfDay as Exclude<TimeOfDay, 'as-photographed'>) : null
  return {
    sameVenue: raw.sameVenue === true,
    cameraMoved: raw.cameraMoved === true,
    keepMissing: strings(raw.keepMissing),
    addedArchitecture: strings(raw.addedArchitecture),
    timeOfDay: time,
    lightingMatches: raw.lightingMatches === true,
    shown: strings(raw.shown),
    missing: strings(raw.missing),
    people: raw.people === true,
    text: raw.text === true,
    verdict,
    notes: strings(raw.notes),
  }
}

/**
 * One verdict from the two halves. The frame can only make things worse: a
 * look the judge passed but whose frame changed has failed. The edge
 * agreement rides along as a measurement — it breaks ties between two
 * attempts and feeds the probe — and never decides. A camera the judge saw
 * move is a room that is not the same room, whatever it said to that
 * question, and at best a drift. A look the judge never saw is `unchecked`
 * unless the frame alone condemns it.
 */
export function combine(parts: { readonly frameKept: boolean; readonly edgeAgreement: number | null; readonly judged: JudgeAnswer | null }): LookCheck {
  const notes: string[] = []
  let verdict: LookCheck['verdict'] = parts.judged?.verdict ?? 'unchecked'
  const sameVenue = parts.judged ? parts.judged.sameVenue && !parts.judged.cameraMoved : null
  if (parts.judged) {
    const halfShown = parts.judged.shown.length + parts.judged.missing.length === 0 || parts.judged.shown.length * 2 >= parts.judged.shown.length + parts.judged.missing.length
    // The judge's own bar, held to: a pass has to earn it on every count.
    if (verdict === 'pass' && !(sameVenue && parts.judged.keepMissing.length === 0 && parts.judged.lightingMatches && halfShown)) verdict = 'drift'
    if (parts.judged.people || parts.judged.text) verdict = 'fail'
    notes.push(...parts.judged.notes)
    if (parts.judged.cameraMoved && !notes.some((note) => /camera/i.test(note))) notes.unshift('the camera moved: the building’s lines stand twice in the overlay')
  }
  if (!parts.frameKept) {
    verdict = 'fail'
    notes.unshift('the frame changed shape')
  }
  return {
    verdict,
    frameKept: parts.frameKept,
    edgeAgreement: parts.edgeAgreement,
    sameVenue,
    keepMissing: parts.judged?.keepMissing ?? [],
    addedArchitecture: parts.judged?.addedArchitecture ?? [],
    timeOfDay: parts.judged?.timeOfDay ?? null,
    lightingMatches: parts.judged?.lightingMatches ?? null,
    shown: parts.judged?.shown ?? [],
    missing: parts.judged?.missing ?? [],
    people: parts.judged?.people ?? false,
    text: parts.judged?.text ?? false,
    notes,
    method: parts.judged ? 'judge' : 'frame',
  }
}

/** The `check` column, read back leniently: a look judged before a field existed keeps what it has. */
export function readLookCheck(value: unknown): LookCheck | null {
  if (!isRecord(value)) return null
  const verdict = value.verdict
  if (verdict !== 'pass' && verdict !== 'drift' && verdict !== 'fail' && verdict !== 'unchecked') return null
  const strings = (entry: unknown): string[] => (Array.isArray(entry) ? entry.filter((item): item is string => typeof item === 'string') : [])
  const bool = (entry: unknown): boolean | null => (typeof entry === 'boolean' ? entry : null)
  const time = typeof value.timeOfDay === 'string' && TIMES_OF_DAY.includes(value.timeOfDay as TimeOfDay) && value.timeOfDay !== 'as-photographed' ? (value.timeOfDay as Exclude<TimeOfDay, 'as-photographed'>) : null
  return {
    verdict,
    frameKept: value.frameKept !== false,
    edgeAgreement: typeof value.edgeAgreement === 'number' && Number.isFinite(value.edgeAgreement) ? value.edgeAgreement : null,
    sameVenue: bool(value.sameVenue),
    keepMissing: strings(value.keepMissing),
    addedArchitecture: strings(value.addedArchitecture),
    timeOfDay: time,
    lightingMatches: bool(value.lightingMatches),
    shown: strings(value.shown),
    missing: strings(value.missing),
    people: value.people === true,
    text: value.text === true,
    notes: strings(value.notes),
    method: value.method === 'judge' || value.method === 'frame' ? value.method : 'none',
  }
}

/**
 * The venue laid half-transparent over the look, both at the venue's shape.
 *
 * What a person does to check alignment — hold the photograph over the
 * render and look for doubled lines — made into the picture the judge is
 * asked about. Where the camera held, one building with decoration ghosted
 * over it; where it moved, two.
 */
export async function overlay(venue: Buffer, output: Buffer): Promise<Buffer> {
  const { width, height } = await sharp(venue).rotate().metadata()
  const size = width && height ? { width: OVERLAY_WIDTH, height: Math.max(8, Math.round((OVERLAY_WIDTH * height) / width)) } : { width: OVERLAY_WIDTH, height: OVERLAY_WIDTH }
  const ghost = await sharp(venue).rotate().resize({ ...size, fit: 'fill' }).ensureAlpha(0.5).png().toBuffer()
  return sharp(output)
    .rotate()
    .resize({ ...size, fit: 'fill' })
    .composite([{ input: ghost }])
    .jpeg({ quality: 82 })
    .toBuffer()
}

/** The deterministic half: the frame, and how many of the venue's edges the look kept. */
export async function measure(venue: Buffer, output: Buffer): Promise<{ readonly frameKept: boolean; readonly edgeAgreement: number }> {
  const [venueMeta, outputMeta] = await Promise.all([sharp(venue).metadata(), sharp(output).metadata()])
  const frameKept = frameWithin(venueMeta, outputMeta)
  return { frameKept, edgeAgreement: await edgeAgreement(venue, output) }
}

export function frameWithin(venue: { readonly width?: number; readonly height?: number }, output: { readonly width?: number; readonly height?: number }): boolean {
  if (!venue.width || !venue.height || !output.width || !output.height) return true
  const wanted = venue.width / venue.height
  return Math.abs(output.width / output.height - wanted) / wanted <= FRAME_TOLERANCE
}

/**
 * The share of the venue's edges that are still edges in the look.
 *
 * Decoration adds edges, so the metric is not how many edges are new but how
 * many of the room's own lines survive: both pictures at the same 512-wide
 * size, greyscale, Sobel in both directions, a threshold, then the overlap
 * over the venue's own count. Identical pictures score 1; the same room
 * redecorated scores high; a room whose walls slid scores low.
 */
export async function edgeAgreement(venue: Buffer, output: Buffer): Promise<number> {
  const { width, height } = await sharp(venue).metadata()
  const size = width && height ? { width: EDGE_SIZE, height: Math.max(8, Math.round((EDGE_SIZE * height) / width)) } : { width: EDGE_SIZE, height: EDGE_SIZE }
  const [a, b] = await Promise.all([edgeMap(venue, size), edgeMap(output, size)])
  let venueEdges = 0
  let both = 0
  for (let i = 0; i < a.length; i += 1) {
    if (a[i]) {
      venueEdges += 1
      if (b[i]) both += 1
    }
  }
  return venueEdges === 0 ? 1 : both / venueEdges
}

async function edgeMap(image: Buffer, size: { readonly width: number; readonly height: number }): Promise<Uint8Array> {
  const grey = sharp(image).rotate().resize({ width: size.width, height: size.height, fit: 'fill' }).greyscale()
  const [gx, gy] = await Promise.all([
    grey.clone().convolve({ width: 3, height: 3, kernel: [-1, 0, 1, -2, 0, 2, -1, 0, 1] }).raw().toBuffer(),
    grey.clone().convolve({ width: 3, height: 3, kernel: [-1, -2, -1, 0, 0, 0, 1, 2, 1] }).raw().toBuffer(),
  ])
  const edges = new Uint8Array(gx.length)
  for (let i = 0; i < gx.length; i += 1) {
    // sharp clamps a convolution to 0–255, so each direction's magnitude is what survived that clamp; the sum is a fair edge strength.
    if (gx[i]! + gy[i]! > EDGE_THRESHOLD) edges[i] = 1
  }
  return edges
}

function dataUrl(image: Buffer): string {
  return `data:image/jpeg;base64,${image.toString('base64')}`
}

function message(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}
