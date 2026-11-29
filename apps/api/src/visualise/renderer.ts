import { Prisma } from '@prisma/client'
import type { DesignBrief, TimeOfDay } from '@venue/shared'

/**
 * What every image renderer takes and gives back.
 *
 * The venue photo is the picture being edited, whose frame the output
 * follows; the board's pages and the board's own pieces ride beside it as
 * references, with the output aspect set explicitly. Showing the model the
 * pieces themselves is the only way they end up in the render rather than
 * something like them.
 */
export interface RenderReference {
  /** A style picture sets palette and mood; an object picture is a piece to place, faithfully. */
  readonly role: 'style' | 'object'
  /** How the prompt names it: "the mood board", "the brass lantern". */
  readonly name: string
  readonly image: Buffer
  /** For a board sheet: what its pages show, in the board's own words ("Stage", "Sofa Lounge", "Long Table Arrangement"). */
  readonly shows?: readonly string[]
}

export interface RenderInput {
  /** The edit target: the picture whose frame the output follows. */
  readonly venue: Buffer
  /** Shown beside the venue, style first. Empty for a clean, and for a preset with no pictures. */
  readonly references: readonly RenderReference[]
  readonly prompt: string
  readonly negative?: string
  readonly seed?: number
  readonly count: number
  /** The venue's own pixel size; the output is asked for in this shape and cropped back to it exactly. */
  readonly aspect: { readonly width: number; readonly height: number }
}

export interface RenderedImage {
  readonly buffer: Buffer
  /** The seed the provider reports, or the one it was given; null when it says nothing. */
  readonly seed: number | null
}

export interface RenderResult {
  readonly images: readonly RenderedImage[]
  /**
   * What the provider's list says these cost, all together. Null when the
   * model is not on any price list this process can read — the row then
   * waits for the gateway's confirmed charge, and the estimate shown to the
   * user was already null.
   */
  readonly costUsd: Prisma.Decimal | null
  readonly provider: string
  readonly model: string
}

/**
 * One way of turning a venue photo into a dressed one.
 *
 * Two implementations, chosen per deployment: the gateway, which already has
 * the key and the meter, and Replicate, which has models the gateway does
 * not. `configured` is checked at boot and before every run, so a missing
 * key is a 503 that names it rather than a render that fails mid-job.
 */
export interface ImageRenderer {
  readonly name: string
  readonly model: string
  readonly configured: boolean
  /** Why `configured` is false, for the boot log and the estimate. */
  readonly reason: string | null
  /** The list price of one image, for the estimate; null when unknown. */
  pricePerImage(): Prisma.Decimal | null
  render(input: RenderInput): Promise<RenderResult>
}

/**
 * How the render prompt is built. Same pictures, same gate, different words:
 *
 * - `briefed`: the stylist's full `editPrompt` — architecture, ground,
 *   stage and lighting, each spelled out.
 * - `direct`: the shape the founder got a good result from in the Gemini
 *   app — one short paragraph and the pictures, the image model reading the
 *   board itself and deciding the placement.
 */
export type RenderMode = 'briefed' | 'direct'
export const RENDER_MODES: readonly RenderMode[] = ['briefed', 'direct']

/**
 * The fixed half of the preamble: what never changes, whatever the brief.
 *
 * Camera and architecture only. It used to say "the same sky" and "nothing
 * else changed", and for an image model "nothing else" includes the time of
 * day — which is how a note saying "night" lost to the photo's afternoon.
 * The light is decided per run, in the sentence that follows this one.
 */
export const PRESERVATION_FIXED =
  'Edit the venue photograph. Keep the same camera position, lens, angle and crop, and keep every architectural element exactly where it is in the frame: the walls, pillars, arches, beams, windows, doors, ceiling, floor, stairs and fixed light fittings do not move, change shape, multiply or disappear. What is on the left of the photograph stays on the left and what is on the right stays on the right; never mirror the scene. Do not recompose, zoom, pan, re-crop or restage the scene, and do not invent architecture. Photorealistic.'

const TIME_OF_DAY_WORDS: Record<Exclude<TimeOfDay, 'as-photographed'>, string> = {
  morning: 'morning',
  afternoon: 'afternoon daylight',
  'golden-hour': 'golden hour, the last low warm sun before sunset',
  dusk: 'dusk, the sky darkening after sunset',
  night: 'night',
}

/**
 * The per-run half: keep the photograph's light, or change it and say to
 * what. The architecture clause is repeated here on purpose — a lighting
 * change is the moment a model is most tempted to repaint the room.
 */
export function lightingSentence(lighting: DesignBrief['lighting']): string {
  if (lighting.timeOfDay === 'as-photographed') return "Keep the photograph's own lighting and time of day."
  const source = lighting.source.trim().replace(/\.+$/, '')
  return `Change the time of day to ${TIME_OF_DAY_WORDS[lighting.timeOfDay]}${source ? `: ${source}` : ''}. The architecture is unchanged; only the light, the sky seen through openings, and the decoration change.`
}

/**
 * Which picture is which, said in the prompt with a name for each.
 *
 * Google's guidance and the practitioner write-ups agree on the three things
 * that stop a multi-image model returning the original or averaging its
 * references: name every image's role, use editing verbs, and say which one
 * is the edit target. `strict` is the retry after a drift, and asks for the
 * pieces exactly and the walls not at all.
 */
export function roleBlock(references: readonly RenderReference[], strict = false): string {
  const lines: string[] = []
  const total = references.length + 1
  lines.push(
    references.length === 0
      ? 'The image is the venue photograph. It is the image to edit; the output is this photograph with decoration added into it.'
      : `The last image (image ${total}) is the venue photograph. It is the image to edit; the output is this photograph with decoration added into it.`,
  )
  const styles = references.map((reference, index) => ({ reference, index: index + 1 })).filter(({ reference }) => reference.role === 'style')
  const objects = references.map((reference, index) => ({ reference, index: index + 1 })).filter(({ reference }) => reference.role === 'object')
  for (const { reference, index } of styles) {
    const pages = reference.shows && reference.shows.length > 0 ? ` Its pages show: ${reference.shows.join(', ')}.` : ''
    lines.push(`"${capital(reference.name)}" (image ${index}) shows the style, palette, materials and pieces to match — the decoration to build in this venue.${pages} Do not copy its rooms, its people or its framing.`)
  }
  if (objects.length > 0) {
    const named = objects.map(({ reference, index }) => `"${capital(reference.name)}" (image ${index})`).join(', ')
    lines.push(
      `${named} ${objects.length === 1 ? 'is the exact piece' : 'are the exact pieces'} to place in the venue: add ${objects.length === 1 ? 'it' : 'them'} into the photograph, reproducing ${objects.length === 1 ? 'its' : 'their'} shape, material and colour faithfully, sized correctly for the room.`,
    )
  }
  if (strict) {
    lines.push('Place every listed piece; do not substitute similar ones. Do not move any wall, pillar, window or door.')
  }
  return lines.join('\n')
}

/**
 * Every zone of the venue, dressed with what the board shows for it.
 *
 * The direct body used to be the concept alone, and a concept written for
 * the couple can say "keep the lawn open" — which the image model obeyed,
 * and a reception with an empty lawn is not the board. The founder's good
 * result, and the one test that matched it, both told the model where each
 * kind of piece goes and to leave nothing bare. So the direct body says it
 * every time, in the same words.
 */
export const ZONE_PLAN =
  "Dress every zone of the venue with what the mood board shows for it, densely, as a full event: wrap the existing pillars, colonnades and walkways in the board's drapes, garlands and hanging fittings; build the board's stage or backdrop against the far wall or platform the room already faces; fill the open floor or lawn with the board's tables, seating and lounge sets laid out along the ground's own perspective, front to back; hang the board's chandeliers, lanterns or canopy lights overhead across the space; add its candles, florals and props at ground level. Leave no zone empty and add nothing the board does not show."

/**
 * The whole render prompt: the fixed rule, the lighting decision, which
 * picture is which, then the body — the stylist's full instruction in
 * `briefed` mode, or the concept, the zone plan and the couple's own words
 * in `direct` mode.
 */
export function renderPrompt(parts: {
  readonly brief: DesignBrief
  readonly references: readonly RenderReference[]
  readonly mode: RenderMode
  readonly notes: string | null
  readonly strict?: boolean
}): string {
  // What the stylist named as fixed, said by name: "the colonnade on the left" is what stops a model putting it on the right.
  const keep = parts.brief.venueRead.keep.map((item) => item.trim().replace(/[\s,.]*unchanged[.]*$/i, '').trim()).filter((item) => item)
  const kept = keep.length > 0 ? `Keep, exactly as photographed and on the same side of the frame: ${keep.join('; ')}.` : null
  const body =
    parts.mode === 'direct'
      ? [kept, parts.brief.concept.trim(), ZONE_PLAN, parts.notes?.trim() ? `The couple's own notes, to be followed exactly: ${parts.notes.trim()}` : null].filter((part): part is string => !!part).join('\n\n')
      : parts.brief.editPrompt.trim()
  return [PRESERVATION_FIXED, lightingSentence(parts.brief.lighting), roleBlock(parts.references, parts.strict), body].join('\n\n')
}

export const DEFAULT_NEGATIVE =
  'no people, no text, no watermark, no altered architecture, no extra windows or doors, no change of camera angle, no cartoon, no painting'

/**
 * The cleaning instruction: the one edit that takes things away.
 *
 * Fixed, not written by the stylist, because it is the same job on every
 * photo and a paraphrase is a chance to lose a clause. It names what goes
 * and, at greater length, what stays, since the model has to invent whatever
 * the drapes were hiding and the architecture is the one thing it must not
 * invent differently.
 */
export const CLEAN_PROMPT =
  'Edit this photograph of an event venue so that it shows the bare, empty room. Remove every piece of temporary decoration: flowers, floral arrangements, drapes and fabric, garlands, hanging installations, stage dressing and backdrops, furniture, tables and chairs, lighting rigs and trusses, string lights, signage, props, and every person. Keep every architectural element exactly as photographed: the walls, pillars, arches, windows, doors, ceiling, floor, stairs, fixed light fittings and chandeliers, the greenery and sky of an outdoor venue, and the camera position, lens and perspective. Match the original lighting and time of day. Photorealistic; the same venue, undressed.'

export const CLEAN_NEGATIVE =
  'no decoration, no flowers, no drapes, no furniture, no people, no text, no watermark, no altered architecture, no extra windows or doors, no change of camera angle, no cartoon, no painting'

function capital(text: string): string {
  const trimmed = text.trim()
  return trimmed ? trimmed[0]!.toUpperCase() + trimmed.slice(1) : trimmed
}
