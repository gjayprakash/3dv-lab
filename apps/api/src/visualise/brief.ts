import { BadGatewayException, Injectable, Logger } from '@nestjs/common'
import OpenAI from 'openai'
import type { ChatCompletionContentPart, ChatCompletionMessageParam } from 'openai/resources/chat/completions'
import type { AreaKind, DesignBrief, EventFunction, TimeOfDay } from '@venue/shared'
import { DESIGN_BRIEF_SCHEMA, TIMES_OF_DAY } from '@venue/shared'
import { isRecord } from '../common/json'
import { MeshService, type MeshCallContext } from '../mesh/mesh.service'
import { jsonFromReply } from '../mesh/reply-json'
import { DECOR_DEFAULTS, type DecorDefault } from '../decor/decor-defaults'

/** The stylist's model by default: it already takes images and honours a schema. */
const DEFAULT_BRIEF_MODEL = 'openai/gpt-5.6-luna'
/** Tried once when the first answer is not JSON; a different house, so one blind spot is not retried into. */
const FALLBACK_MODEL = 'google/gemini-3.1-flash-lite'
/** A brief is a few paragraphs; the cap covers a thinking model's hidden reasoning too. */
const BRIEF_MAX_TOKENS = 6000
/** How many of a board's scanned pieces to describe; a board of forty is a board of the first thirty. */
export const MAX_BOARD_OBJECTS = 30
/** How many catalogue pieces to name for the function; enough to speak in real things, few enough to read. */
const MAX_CATALOGUE = 28

const HEX = /^#[0-9a-f]{6}$/i

/**
 * A board's piece as the brief is told about it. Read from `MoodBoardObject`
 * rows by the service; kept as its own shape so this module needs no Prisma.
 */
export interface BoardObject {
  /** The `MoodBoardObject` id, or `preset:<slug>` for a house preset's piece; the brief names pieces by it. */
  readonly id: string
  readonly label: string
  readonly category: string
  readonly kind: 'item' | 'scene'
  readonly colors: readonly string[]
  readonly note: string | null
}

export interface BriefInputs {
  /** JPEG bytes of the venue photo, as stored. */
  readonly venue: Buffer
  readonly reference: Buffer | null
  readonly board: {
    readonly name: string
    /** A URL this server wrote, or null. The gateway fetches it. */
    readonly previewUrl: string | null
    readonly palette: readonly string[]
    readonly objects: readonly BoardObject[]
    /** A house preset's one sentence of direction, standing in for the page it does not have. */
    readonly direction?: string
  } | null
  readonly eventFunction: EventFunction
  readonly areaKind: AreaKind
  readonly notes: string | null
  /** From a rebrief: the user's edit of the previous concept, which outranks everything. */
  readonly concept: string | null
}

export interface BriefOutcome {
  readonly brief: DesignBrief
  readonly eventIds: readonly (string | null)[]
}

const SYSTEM_PROMPT = `You are a senior Indian wedding stylist writing a brief for an image model that will redraw a photograph of a venue, dressed for a function. You are given the photo, and when the couple have them, their mood board and a style reference. Respond only with JSON matching the schema.

The photograph is the venue as it is. Its architecture is sacred: every wall, pillar, arch, window, door, ceiling, floor, stair and the camera's own angle stay exactly as photographed. Read the room first and write what you see in "venueRead": what kind of space it is, where the eye lands and where the hero piece should go and why, what the photograph's light is doing (a description of the photo, not a decision), and in "keep" a list of the architecture that must not change — named specifically, "the six white pillars", "the coffered ceiling with the brass chandelier", "the arched windows on the left wall", never "the room". An indoor venue always has things to keep; a lawn keeps its trees, its edges and its sky. Say in "alreadyDecorated" whether the photograph already shows an event's temporary decoration — drapes, garlands, flower arrangements, dressed tables and chairs, a rigged or dressed stage, string lights — and in "decoratedReason" one short line naming what you see, or an empty string when the room is bare. Architecture, fixed fittings and planting are not decoration.

"lighting" is a decision, not a description, and it is made in this order: the couple's "notes" or an edited "concept" naming a time of day always win; then a preset's "direction"; then the function's own default — sangeet and reception are night, haldi and mehendi are daytime, pheras keeps the photograph's light unless the notes say otherwise; then the photograph as it is. "expectedLighting" in the input is that decision already made: set "lighting.timeOfDay" to it (when it allows two, choose the one that suits the photo), write in "lighting.source" what lights the scene ("warm string lights and candle light, the room otherwise dark"), and in "lighting.reason" one line naming the rule that decided it ("the notes say night time"). A brief whose time of day contradicts the notes is rejected.

The board leads the look. Match its palette, materials and mood faithfully — name the pieces on it, and use its colours as "palette": exactly as given when "palette" lists them, and read off the board's pages as hexes when the list is empty. When "boardObjects" are listed, those are the pieces the couple's own board actually shows, each with an "id": every one of them must appear either in "mustShow" — the ones that carry the look and suit this venue and function, which the image model will be shown as pictures and made to include — or in "mayOmit" with a reason ("a swing needs a lawn; this is a hall"). Choose generously: every piece that suits this venue and function, up to ten, fewer only when the board has fewer or they truly do not fit. The look is judged on how much of the board is in it, and a render given two pieces of twenty will not read as this board. Every "mustShow" label must be named in "editPrompt" with where it goes. A reference photo, when given with a board, shows the finish being asked for; take its density and its lighting. When there is no board and a reference photo is given, the reference IS the look: reproduce its decoration on this venue — read its palette into "palette" as hexes, name its materials, its flowers and its pieces, match how densely it is dressed and how it is lit, and describe all of it concretely in "editPrompt" — adapted to this room's architecture, never copying the reference's room. Without a board or a reference the house style is an Indian wedding: marigold and saffron, deep red and maroon, gold on every frame and pillar, ivory underneath; drapes with garlands on the walls, cloth on every table, a mandap or a floral arch at the head.

The couple's "notes" outrank the board and the house style. When "concept" is given, the couple have already edited the idea: keep to it and change only what makes it paintable.

The function decides the set: haldi is yellow and marigold, low seating, a small canopy; mehendi is greens and pinks, floral swings, cushions, lanterns; sangeet is a stage, a dance floor, dramatic lighting; pheras is the mandap — four pillars, a canopy, fire in the middle, garlands, seating in rows facing it; reception is the head table or sweetheart table, a backdrop, round tables dressed, a lit ceiling.

Write "editPrompt" for an image model, not for a person, in four labelled parts, in this order, so no region of the frame is left to the model's imagination. "LIGHTING:" the decided time of day and its sources — and when it differs from the photograph, this part comes first and opens the prompt ("Night. The room is lit only by …"). "ARCHITECTURE:" how the existing pillars, walls, beams and walkways are wrapped or lit, with every entry in "keep" named and followed by the word "unchanged". "GROUND:" the tables, seating, aisle or dance floor mapped onto the floor or lawn along its perspective. "STAGE / FOCAL:" the mandap or backdrop against the wall the venue read chose. Concrete nouns, materials, colours, where each thing stands relative to what is already in the photo. Name real pieces from "catalogue" when they fit. No adjectives without a noun; no "elegant", "beautiful", "stunning".

"negativePrompt" is what must not appear: always people, text, watermarks, altered or invented architecture, extra windows or doors, a changed camera angle; add whatever the board would hate. "concept" is one paragraph in the couple's own language — this is what they read before they pay for the pictures; it says the time of day too. "pieces" is the catalogue names you used.`

/**
 * The stylist's half of a visualisation: read the venue and the board, write
 * the instruction the image model will paint from.
 *
 * Cheap and shown before the expensive call, which is the whole argument for
 * two stages: a hall read as a lawn, or a board's peach read as pink, is
 * corrected here for the price of a sentence rather than four renders.
 */
@Injectable()
export class BriefWriter {
  private readonly logger = new Logger(BriefWriter.name)
  readonly model: string

  constructor(private readonly mesh: MeshService) {
    this.model = mesh.model('MESH_VISUALISE_MODEL', mesh.model('MESH_MODEL', DEFAULT_BRIEF_MODEL))
  }

  async write(ctx: Omit<MeshCallContext, 'purpose'>, inputs: BriefInputs): Promise<BriefOutcome> {
    const messages = messagesFor(inputs)
    const eventIds: (string | null)[] = []
    let raw = await this.complete({ ...ctx, purpose: 'brief', attemptNo: 1 }, this.model, messages, eventIds)
    if (raw === null) {
      this.logger.warn(`${this.model} returned no parseable brief; retrying with ${FALLBACK_MODEL}`)
      raw = await this.complete({ ...ctx, purpose: 'brief-fallback', attemptNo: 2, isRetry: true }, FALLBACK_MODEL, messages, eventIds)
    }
    if (raw === null) throw new BadGatewayException('The stylist model did not return a usable brief.')
    const options = {
      indoor: inputs.areaKind === 'hall' || inputs.areaKind === 'other',
      fresh: true,
      boardObjects: inputs.board?.objects ?? [],
      expected: decideTimeOfDay(inputs),
    }
    const first = this.check(raw, options)
    if (first.brief) return { brief: first.brief, eventIds }

    // Valid JSON, unusable brief: paid for, and not a success. The stylist is
    // told exactly what was wrong and asked once more — a rejected brief
    // costs half a cent, a failed run costs the user a second Generate.
    await this.mesh.markInvalidOutput(eventIds[eventIds.length - 1] ?? null, first.problem)
    this.logger.warn(`${this.model}: ${first.problem}; asking once more`)
    const corrected = await this.complete(
      { ...ctx, purpose: 'brief-correction', attemptNo: eventIds.length + 1, isRetry: true },
      this.model,
      [...messages, { role: 'assistant', content: JSON.stringify(raw) }, { role: 'user', content: `That brief was rejected: ${first.problem} Answer again with the whole brief, corrected.` }],
      eventIds,
    )
    if (corrected === null) throw new BadGatewayException(first.problem)
    const second = this.check(corrected, options)
    if (second.brief) return { brief: second.brief, eventIds }
    await this.mesh.markInvalidOutput(eventIds[eventIds.length - 1] ?? null, second.problem)
    throw new BadGatewayException(second.problem)
  }

  /**
   * The brief, validated — with one allowance. A board of twenty pieces is a
   * long list, and a stylist that placed seventeen of them has not dropped
   * the other three silently once each is excused with a reason that says
   * so. Everything else the validation rejects is a real fault: a contradicted
   * time of day, a missing part, a promise the prompt never keeps.
   */
  private check(raw: unknown, options: Parameters<typeof validateBrief>[1]): { readonly brief: DesignBrief; readonly problem?: undefined } | { readonly brief?: undefined; readonly problem: string } {
    try {
      return { brief: validateBrief(raw, options) }
    } catch (cause) {
      const problem = cause instanceof Error ? cause.message : String(cause)
      const excused = excuseUnplaced(raw, options.boardObjects ?? [])
      if (excused) {
        try {
          return { brief: validateBrief(excused, options) }
        } catch {
          // The unplaced pieces were not the only fault; the first problem is the one to report.
        }
      }
      return { problem }
    }
  }

  /** One metered completion, parsed; null when the answer is not JSON, which is written against the row. */
  private async complete(ctx: MeshCallContext, model: string, messages: ChatCompletionMessageParam[], eventIds: (string | null)[]): Promise<unknown | null> {
    let completion
    try {
      completion = await this.mesh.complete(ctx, {
        model,
        messages,
        temperature: 0.5,
        max_tokens: BRIEF_MAX_TOKENS,
        response_format: { type: 'json_schema', json_schema: { name: 'design_brief', schema: DESIGN_BRIEF_SCHEMA } },
      })
    } catch (cause) {
      if (cause instanceof OpenAI.APIError) {
        this.logger.error(`${model}: ${cause.status ?? 'network'} ${cause.message} (request ${cause.requestID ?? '?'})`)
        throw new BadGatewayException(`The stylist model refused the request (${cause.status ?? 'no response'}): ${cause.message}`)
      }
      throw cause
    }
    eventIds.push(completion.eventId)

    const cutOff = MeshService.truncationOf(completion.response)
    if (cutOff) {
      this.logger.warn(`${model}: ${cutOff}`)
      await this.mesh.markInvalidOutput(completion.eventId, cutOff)
      return null
    }
    const content = completion.response.choices[0]?.message.content
    if (typeof content !== 'string' || content.trim() === '') {
      await this.mesh.markInvalidOutput(completion.eventId, 'The answer was empty.')
      return null
    }
    try {
      return JSON.parse(jsonFromReply(content)) as unknown
    } catch {
      await this.mesh.markInvalidOutput(completion.eventId, 'The answer was not JSON.')
      return null
    }
  }
}

function messagesFor(inputs: BriefInputs): ChatCompletionMessageParam[] {
  const catalogue = catalogueFor(inputs.eventFunction).map((item) => ({ name: item.name, description: item.description }))
  const expected = decideTimeOfDay(inputs)
  const text = {
    function: inputs.eventFunction,
    area: inputs.areaKind,
    notes: inputs.notes ?? '',
    concept: inputs.concept ?? '',
    // Already decided, deterministically, from the same inputs the brief is checked against.
    expectedLighting: { timeOfDay: expected.allowed.length === 1 ? expected.allowed[0] : expected.allowed, reason: expected.reason },
    board: inputs.board
      ? {
          name: inputs.board.name,
          palette: inputs.board.palette,
          boardObjects: inputs.board.objects,
          ...(inputs.board.direction ? { direction: inputs.board.direction } : {}),
        }
      : null,
    images: [
      'The first image is the venue photograph to be dressed.',
      ...(inputs.board?.previewUrl ? ['The next image is the couple’s mood board.'] : []),
      ...(inputs.reference ? [inputs.board ? 'The last image is a style reference showing the finish being asked for.' : 'The last image is the reference: the look to reproduce on this venue.'] : []),
    ].join(' '),
    catalogue,
  }
  const parts: ChatCompletionContentPart[] = [
    { type: 'text', text: JSON.stringify(text) },
    { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${inputs.venue.toString('base64')}`, detail: 'high' } },
  ]
  if (inputs.board?.previewUrl) parts.push({ type: 'image_url', image_url: { url: inputs.board.previewUrl, detail: 'high' } })
  // The one source of the look deserves to be read properly; a finish hint beside a board does not.
  if (inputs.reference) parts.push({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${inputs.reference.toString('base64')}`, detail: inputs.board ? 'low' : 'high' } })
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: parts },
  ]
}

/**
 * The catalogue pieces a function is likely to want, by category, so the brief
 * can name real things. Not a filter on what the image model may paint — it
 * paints what it is told — but on what the stylist is reminded exists.
 */
export function catalogueFor(eventFunction: EventFunction): readonly DecorDefault[] {
  const wanted: readonly string[] =
    eventFunction === 'pheras' ? ['structures', 'florals', 'seating', 'flooring', 'lighting', 'drapery']
    : eventFunction === 'reception' ? ['tables', 'seating', 'structures', 'lighting', 'florals', 'drapery', 'stations']
    : eventFunction === 'sangeet' ? ['structures', 'lighting', 'flooring', 'seating', 'props', 'drapery']
    : eventFunction === 'haldi' ? ['seating', 'florals', 'structures', 'props', 'greenery']
    : eventFunction === 'mehendi' ? ['seating', 'florals', 'greenery', 'props', 'lighting', 'structures']
    : ['structures', 'florals', 'seating', 'lighting', 'tables', 'drapery']
  const rank = new Map(wanted.map((category, index) => [category, index]))
  return [...DECOR_DEFAULTS]
    .filter((item) => rank.has(item.category))
    .sort((a, b) => (rank.get(a.category) ?? 99) - (rank.get(b.category) ?? 99))
    .slice(0, MAX_CATALOGUE)
}

/**
 * Turns whatever the model said into a brief the renderer can trust.
 *
 * The schema constrains shape, not meaning. What is checked here is what the
 * whole feature rests on: for an indoor venue there must be architecture to
 * keep, and every kept thing must be named in the edit prompt as unchanged —
 * a brief that lists "the six pillars" under keep and never mentions them to
 * the image model has kept nothing. The same for the board: every piece it
 * shows is either promised (and then named in the prompt) or excused with a
 * reason; and the time of day is the one the inputs decided, not the one the
 * photograph suggested. Palette entries that are not hexes are dropped rather
 * than failed; a colour is a preference, the pillars are not.
 *
 * `fresh` is a brief straight from the model, held to all of it. A brief read
 * back off a row is held only to its shape, so briefs written before the
 * lighting decision existed still render — as photographed, as they always
 * did.
 */
export function validateBrief(
  raw: unknown,
  options: {
    readonly indoor: boolean
    readonly fresh?: boolean
    /** The board's pieces the stylist was shown; each `item` must be promised or excused. */
    readonly boardObjects?: readonly Pick<BoardObject, 'id' | 'label' | 'kind'>[]
    /** The time of day the inputs decided; the brief must agree. */
    readonly expected?: TimeDecision
  },
): DesignBrief {
  if (!isRecord(raw)) throw new Error('The brief was not an object.')
  const read = isRecord(raw.venueRead) ? raw.venueRead : null
  if (!read) throw new Error('The brief has no venue reading.')
  const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string' && entry.trim() !== '').map((entry) => entry.trim()) : [])
  const keep = strings(read.keep)
  const editPrompt = typeof raw.editPrompt === 'string' ? raw.editPrompt.trim() : ''
  const concept = typeof raw.concept === 'string' ? raw.concept.trim() : ''
  if (editPrompt.length < 40) throw new Error('The brief’s edit prompt is empty or too short to paint from.')
  if (concept === '') throw new Error('The brief has no concept for the couple to read.')
  if (options.indoor && keep.length === 0) throw new Error('The brief keeps no architecture, and this is an indoor venue.')

  const lower = editPrompt.toLowerCase()
  const missing = keep.filter((item) => !mentions(lower, item))
  if (missing.length > 0) {
    throw new Error(`The brief says to keep ${quote(missing)} but never tells the image model so.`)
  }

  // The lighting decision. Absent only on a brief written before there was one.
  const lit = isRecord(raw.lighting) ? raw.lighting : null
  if (!lit && options.fresh) throw new Error('The brief made no lighting decision.')
  const timeOfDay = lit && typeof lit.timeOfDay === 'string' && TIMES_OF_DAY.includes(lit.timeOfDay as TimeOfDay) ? (lit.timeOfDay as TimeOfDay) : 'as-photographed'
  if (options.fresh && options.expected && !options.expected.allowed.includes(timeOfDay)) {
    throw new Error(`${capitalise(options.expected.reason)}, but the brief decided ${timeOfDay}.`)
  }

  // Every board piece promised or excused, and every promise kept in the prompt.
  const mustShowRaw = readEntries(raw.mustShow, 'label').map((entry) => ({ objectId: entry.objectId, label: entry.text }))
  const mayOmitRaw = readEntries(raw.mayOmit, 'reason').map((entry) => ({ objectId: entry.objectId, reason: entry.text }))
  const items = (options.boardObjects ?? []).filter((object) => object.kind === 'item')
  const known = new Set(items.map((object) => object.id))
  let mustShow = items.length > 0 ? mustShowRaw.filter((entry) => known.has(entry.objectId)) : mustShowRaw
  let mayOmit = items.length > 0 ? mayOmitRaw.filter((entry) => known.has(entry.objectId)) : mayOmitRaw
  if (mustShow.length > MAX_MUST_SHOW) {
    // Past what the render model places faithfully, the rest are excused rather than dropped without a word.
    mayOmit = [...mayOmit, ...mustShow.slice(MAX_MUST_SHOW).map((entry) => ({ objectId: entry.objectId, reason: `beyond the ${MAX_MUST_SHOW} pieces that carry the look` }))]
    mustShow = mustShow.slice(0, MAX_MUST_SHOW)
  }
  if (options.fresh && items.length > 0) {
    const placed = new Set([...mustShow, ...mayOmit].map((entry) => entry.objectId))
    const unplaced = items.filter((object) => !placed.has(object.id))
    if (unplaced.length > 0) throw new Error(`The brief neither shows nor excuses ${quote(unplaced.map((object) => object.label))} from the board.`)
    const unmentioned = mustShow.filter((entry) => !mentions(lower, entry.label))
    if (unmentioned.length > 0) throw new Error(`The brief promises ${quote(unmentioned.map((entry) => entry.label))} from the board but never tells the image model so.`)
  }

  if (options.fresh) {
    const absent = EDIT_PARTS.filter(([, pattern]) => !pattern.test(editPrompt)).map(([label]) => label)
    if (absent.length > 0) throw new Error(`The edit prompt is missing its ${absent.join(', ')} part${absent.length === 1 ? '' : 's'}.`)
  }

  return {
    venueRead: {
      kind: typeof read.kind === 'string' ? read.kind.trim() : '',
      focalArea: typeof read.focalArea === 'string' ? read.focalArea.trim() : '',
      lighting: typeof read.lighting === 'string' ? read.lighting.trim() : '',
      keep,
      // Briefs written before the question was asked read as undecorated.
      alreadyDecorated: read.alreadyDecorated === true,
      decoratedReason: typeof read.decoratedReason === 'string' ? read.decoratedReason.trim() : '',
    },
    lighting: {
      timeOfDay,
      source: lit && typeof lit.source === 'string' ? lit.source.trim() : '',
      reason: lit && typeof lit.reason === 'string' ? lit.reason.trim() : '',
    },
    mustShow,
    mayOmit,
    concept,
    editPrompt,
    negativePrompt: typeof raw.negativePrompt === 'string' ? raw.negativePrompt.trim() : '',
    palette: strings(raw.palette).filter((hex) => HEX.test(hex)).map((hex) => hex.toLowerCase()),
    pieces: strings(raw.pieces),
  }
}

/**
 * How many board pieces a render is shown as their own pictures and asked to
 * place: ten, the number Google documents as placed with high fidelity by
 * the render model (Gemini 3.1 Flash Image; the Pro model documents six).
 * The board's pages take whatever picture slots are left.
 */
const MAX_MUST_SHOW = 10

/** The reason written against a piece the stylist neither promised nor excused; visible in the brief, so nothing is dropped silently. */
export const UNPLACED_REASON = 'the stylist did not place it; left out of the render'

/**
 * The brief with every board piece the stylist forgot excused explicitly.
 * Null when there was nothing to excuse, or nothing to excuse it on.
 */
export function excuseUnplaced(raw: unknown, boardObjects: readonly Pick<BoardObject, 'id' | 'label' | 'kind'>[]): Record<string, unknown> | null {
  if (!isRecord(raw)) return null
  const placed = new Set([...readEntries(raw.mustShow, 'label'), ...readEntries(raw.mayOmit, 'reason')].map((entry) => entry.objectId))
  const forgotten = boardObjects.filter((object) => object.kind === 'item' && !placed.has(object.id))
  if (forgotten.length === 0) return null
  const mayOmit = Array.isArray(raw.mayOmit) ? raw.mayOmit : []
  return { ...raw, mayOmit: [...mayOmit, ...forgotten.map((object) => ({ objectId: object.id, reason: UNPLACED_REASON }))] }
}

/** The four parts an edit prompt must have, so no region of the frame is left to the model. */
const EDIT_PARTS: readonly (readonly [string, RegExp])[] = [
  ['ARCHITECTURE', /\bARCHITECTURE\b/i],
  ['GROUND', /\bGROUND\b/i],
  ['STAGE / FOCAL', /\b(STAGE|FOCAL)\b/i],
  ['LIGHTING', /\bLIGHTING\b/i],
]

/** `{ objectId, <key> }` rows, with anything that is not one dropped. */
function readEntries(value: unknown, key: 'label' | 'reason'): { objectId: string; text: string }[] {
  if (!Array.isArray(value)) return []
  const out: { objectId: string; text: string }[] = []
  for (const entry of value) {
    if (!isRecord(entry) || typeof entry.objectId !== 'string' || entry.objectId.trim() === '') continue
    const text = entry[key]
    out.push({ objectId: entry.objectId.trim(), text: typeof text === 'string' ? text.trim() : '' })
  }
  return out
}

/**
 * The time of day, decided from the inputs in the order the brief must
 * follow: the couple's notes, then an edited concept, then a preset's
 * direction, then the function's default, then the photograph. Deterministic
 * on purpose — the stylist is told the answer and checked against it, so
 * "night time" in the notes can never lose to the photo's afternoon.
 */
export interface TimeDecision {
  /** One value, or the two a word like "daytime" allows. */
  readonly allowed: readonly TimeOfDay[]
  /** "the notes say night time" — the sentence the brief's reason should echo. */
  readonly reason: string
  readonly rule: 'notes' | 'concept' | 'preset' | 'function' | 'photo'
}

export function decideTimeOfDay(inputs: {
  readonly notes: string | null
  readonly concept: string | null
  readonly board: { readonly direction?: string } | null
  readonly eventFunction: EventFunction
}): TimeDecision {
  const fromNotes = timeOfDayIn(inputs.notes)
  if (fromNotes) return { allowed: fromNotes.allowed, reason: `the notes say ${fromNotes.said}`, rule: 'notes' }
  const fromConcept = timeOfDayIn(inputs.concept)
  if (fromConcept) return { allowed: fromConcept.allowed, reason: `the concept says ${fromConcept.said}`, rule: 'concept' }
  const fromPreset = timeOfDayIn(inputs.board?.direction ?? null)
  if (fromPreset) return { allowed: fromPreset.allowed, reason: `the preset says ${fromPreset.said}`, rule: 'preset' }
  switch (inputs.eventFunction) {
    case 'sangeet':
    case 'reception':
      return { allowed: ['night'], reason: `a ${inputs.eventFunction} is held at night`, rule: 'function' }
    case 'haldi':
    case 'mehendi':
      return { allowed: ['morning', 'afternoon'], reason: `a ${inputs.eventFunction} is held in the daytime`, rule: 'function' }
    default:
      return { allowed: ['as-photographed'], reason: 'nothing asked for a time of day, so the photograph keeps its own', rule: 'photo' }
  }
}

/**
 * The time of day a sentence asks for, if it asks for one. The first time
 * word wins, so "not the afternoon — night time" reads as afternoon; the
 * notes are short and people rarely write that way, and the stylist's
 * reason line shows what was read.
 */
export function timeOfDayIn(text: string | null | undefined): { readonly said: string; readonly allowed: readonly TimeOfDay[] } | null {
  if (!text) return null
  const lower = text.toLowerCase()
  let best: { said: string; allowed: readonly TimeOfDay[]; at: number } | null = null
  for (const [pattern, allowed] of TIME_WORDS) {
    const match = pattern.exec(lower)
    if (match && (best === null || match.index < best.at)) best = { said: match[0], allowed, at: match.index }
  }
  return best ? { said: best.said, allowed: best.allowed } : null
}

const TIME_WORDS: readonly (readonly [RegExp, readonly TimeOfDay[]])[] = [
  [/\b(?:night[- ]?time|night|after dark|midnight|nocturnal)\b/, ['night']],
  [/\b(?:dusk|twilight|evening|after sunset|blue hour)\b/, ['dusk']],
  [/\b(?:golden hour|sunset|sundown)\b/, ['golden-hour']],
  [/\b(?:afternoon|midday|noon)\b/, ['afternoon']],
  [/\b(?:morning|sunrise|dawn|daybreak)\b/, ['morning']],
  [/\b(?:day[- ]?time|day[- ]?light|in the day|during the day|by day)\b/, ['morning', 'afternoon']],
  [/\b(?:as photographed|as in the photo|the photo'?s? own light|keep the light)\b/, ['as-photographed']],
]

function capitalise(text: string): string {
  return text ? text[0]!.toUpperCase() + text.slice(1) : text
}

/**
 * Whether the prompt names a kept thing. Loose on purpose: "the six white
 * pillars" is mentioned by "six white pillars unchanged" and by "the pillars
 * (unchanged)"; what it must not pass is a prompt that never says pillars.
 */
export function mentions(prompt: string, item: string): boolean {
  const words = item.toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').split(/\s+/).filter((word) => word.length > 3 && !STOP.has(word))
  if (words.length === 0) return prompt.includes(item.toLowerCase())
  const head = words[words.length - 1] ?? ''
  return prompt.includes(head) || words.every((word) => prompt.includes(word))
}

const STOP = new Set(['the', 'with', 'and', 'that', 'this', 'from', 'over', 'along', 'white', 'large', 'small', 'left', 'right', 'wall', 'walls'])

function quote(items: readonly string[]): string {
  return items.map((item) => `“${item}”`).join(', ')
}
