import { Prisma } from '@prisma/client'
import type { VideoCapabilities, VideoSettings } from '@venue/shared'

/**
 * Turning one dressed look into a short film of that same venue.
 *
 * The contract is deliberately two calls rather than one: a video takes one
 * to three minutes, far longer than any request should be held open, so
 * `start` hands back the provider's own job id and `poll` asks after it. That
 * id is written to the row before the first poll, which is what lets a
 * deploy restart mid-film resume the same job instead of paying for a second.
 */
export interface VideoRenderer {
  readonly name: string
  readonly model: string
  readonly configured: boolean
  /** Why `configured` is false: the variable that is missing. */
  readonly reason: string | null
  /** What this model actually accepts; the server films within it. */
  capabilities(): VideoCapabilities
  /** The list price of a second of film at these settings, or null when the list does not say. */
  pricePerSecond(settings: Pick<VideoSettings, 'resolution' | 'audio'>): Prisma.Decimal | null
  start(input: VideoRenderInput): Promise<{ readonly jobId: string }>
  poll(jobId: string): Promise<VideoPollResult>
}

export interface VideoRenderInput {
  /** The look, whole, fitted into the asked-for shape. The film's first frame, and the anchor everything else is judged against. */
  readonly firstFrame: Buffer
  readonly prompt: string
  readonly negative?: string
  readonly durationSeconds: number
  readonly resolution: string
  readonly aspect: string
  readonly audio: boolean
  /** Set on the retry, or the second attempt is the first one again. */
  readonly seed?: number
}

export interface VideoPollResult {
  readonly state: 'running' | 'done' | 'failed'
  readonly error?: string
  /** Fetched only when asked for, because the provider's URL expires and the bytes are tens of megabytes. */
  readonly video?: () => Promise<Buffer>
  /** What the provider says it charged, once it says; null until then. */
  readonly costUsd?: Prisma.Decimal | null
}

/**
 * The rule, said first.
 *
 * A video model reads the first frame as a suggestion unless told otherwise,
 * and it has two favourite ways of breaking a venue: a room that rearranges
 * itself as the camera moves, and decoration that arrives piece by piece as
 * the clip plays because the model took "a wedding venue" to mean "a venue
 * being dressed". Both are ruled out here before the shot is described.
 */
export const VIDEO_PRESERVATION_PREAMBLE =
  'This is a real wedding venue, photographed, fully decorated for the event. The first frame is that photograph. The decoration is complete from the very first frame: nothing is added, set up, unwrapped or arranged while the film plays, and nothing appears or disappears. The architecture stays exactly as photographed: the walls, pillars, arches, windows, doors, ceiling, floor and fixed lights keep their shape, their number and their place. Nothing in the room moves except fabric, leaves, flowers and candle flames, and those only gently. One continuous shot: no cuts, no transitions, no change of location, and no people.'

/**
 * The one shot this feature makes.
 *
 * A walk, because that is what a couple who cannot visit would film if they
 * could: the camera goes into the room and looks around it. Every clause is
 * there against a way the first films went wrong — a camera that sat still
 * while the room performed for it, a stage that grew as the lens crept up to
 * it, a side of the venue that never appeared.
 */
export const VIDEO_WALK =
  'Film it as a walk. A person holding a camera at eye height walks slowly and steadily into the venue from where the photograph was taken, the way a guest would, and the camera moves forward the whole time: it never stands still and it never zooms. As it walks it turns gently to take in the whole venue in turn — the left side, the right side, up to the ceiling, down to the floor, and on to the far end — so that by the last frame every part of the room has been shown. Wide-angle lens, everything kept in frame, nothing cut off at the edges. It looks like real footage recorded in the venue today.'

/**
 * Added when the look did not fit the asked-for shape and was fitted whole
 * with soft bands beside it, rather than cropped. The model is told what the
 * bands are so it neither films them as bars nor treats them as a border.
 */
export const VIDEO_PADDED =
  'The soft blurred bands at the edges of the first frame are simply the parts of this same room the photograph did not reach. As the camera moves, show them as the room continuing naturally — the same walls, ceiling and floor — never as bars, borders or blur.'

/** Added to the retry after a drift: the same walk, gentler. */
export const VIDEO_STEADIER =
  'Walk more slowly and turn less. The priority is that the room stays exactly the room in the first frame, from the first frame to the last.'

/** What must not appear. Sent as `negative_prompt` where the model takes one, appended as "Avoid:" where it does not. */
export const VIDEO_NEGATIVE =
  'people, faces, crowds, hands, text, captions, logos, watermarks, extra doors or windows, new rooms, changing or warping architecture, morphing furniture, decorations appearing or being set up, flickering, strobing, fast camera movement, shaky camera, zooming in, close-ups, static camera, cuts, scene changes, black bars, blurred bands, cartoon, illustration'

/**
 * The whole instruction, assembled from the parts that each have a reason to
 * be there: the rule, the architecture the stylist named, the light it read,
 * then the walk, and last anything about this particular frame or attempt.
 *
 * The walk comes after everything that must not move because the last thing
 * said is the thing a model weighs most, and the walk is the only part that
 * is about movement.
 */
export function assembleVideoPrompt(parts: {
  readonly keep: readonly string[]
  readonly lighting: string
  /** The first frame carries soft bands because the look was not this shape. */
  readonly padded?: boolean
  /** The retry after a drift. */
  readonly steadier?: boolean
}): string {
  // The stylist's brief already ends each item with "unchanged"; said once, not twice.
  const keep = parts.keep
    .map((item) => item.trim().replace(/[\s,.]*unchanged[.]*$/i, '').trim())
    .filter((item) => item)
    .map((item) => `${item} unchanged`)
  return [
    VIDEO_PRESERVATION_PREAMBLE,
    keep.length > 0 ? `Keep, exactly as photographed: ${keep.join('; ')}.` : null,
    lightSentence(parts.lighting),
    VIDEO_WALK,
    parts.padded ? VIDEO_PADDED : null,
    parts.steadier ? VIDEO_STEADIER : null,
  ]
    .filter((part): part is string => !!part)
    .join('\n\n')
}

/**
 * The light, as one sentence that reads whichever way the stylist wrote it:
 * a phrase ("warm evening light from the left") is given a subject, a
 * sentence of its own ("The photograph shows…") is left as it is.
 */
function lightSentence(lighting: string): string | null {
  const text = lighting.trim().replace(/\.+$/, '')
  if (!text) return null
  const sentence = /^[A-Z]/.test(text) ? `${text}.` : `The light is ${text}.`
  return `${sentence} It stays that way for the whole film.`
}
