/**
 * Reading a mood board for the objects on it.
 *
 * A board is a page of pictures: chairs, arches, table settings, lanterns.
 * The scanner looks at every page, names each physical object it can see
 * clearly, and cuts it out of the page with its background removed. What
 * comes back is a grid of candidates — one per thing seen, never matched
 * against the catalogue, because the point is what *this* board shows.
 *
 * Nothing here generates 3D. The cutouts and the real-world sizes beside them
 * are what a later phase will hand to a mesh generator.
 */
import type { DecorCategory, MountSurface } from './decor'
import { DECOR_CATEGORIES, MOUNT_SURFACES } from './decor'

/** How far a pass over a board's pages has got. */
export type ScanStatus = 'pending' | 'rendering' | 'detecting' | 'segmenting' | 'ready' | 'failed'

/** A detected object's journey; only the first two are reachable in this phase. */
export type ObjectStatus = 'detected' | 'queued' | 'generating' | 'ready' | 'failed'

/** Statuses the client should keep polling through. */
export const SCAN_IN_PROGRESS: readonly ScanStatus[] = ['pending', 'rendering', 'detecting', 'segmenting']

/** `[width, depth, height]` in metres. */
export type EstimatedSize = readonly [number, number, number]

/**
 * Whether a page presents one piece on its own or a whole arrangement.
 *
 * A spec sheet — one item, orthographic views, clean ground — is an `item` and
 * can become a catalogue piece on its own. An in-situ render is a `scene`: a
 * reference for how it all goes together, not a thing to model.
 */
export type PageKind = 'item' | 'scene'
export const PAGE_KINDS: readonly PageKind[] = ['item', 'scene']

export interface MoodBoardObjectSummary {
  readonly id: string
  readonly page: number
  readonly label: string
  readonly category: DecorCategory
  readonly mount: MountSurface
  readonly confidence: number
  readonly kind: PageKind
  /** Material, finish, dimensions — whatever the page states. Null when it says nothing. */
  readonly note: string | null
  readonly estimatedSize: EstimatedSize
  readonly colors: readonly string[]
  /** The page's own artwork, as it appears on the board. */
  readonly imageUrl: string
  readonly width: number
  readonly height: number
  readonly status: ObjectStatus
  readonly createdAt: string
}

export interface MoodBoardScanSummary {
  readonly id: string
  readonly moodBoardId: string
  readonly status: ScanStatus
  readonly pagesScanned: number
  /** Pages the scan will look at: the board's own count, capped by the server. */
  readonly pageTarget: number
  readonly objectCount: number
  readonly costUsd: string
  readonly error: string | null
  readonly createdAt: string
  readonly completedAt: string | null
}

/** A scan with the objects it produced; what the detail page polls. */
export interface MoodBoardScanDetail extends MoodBoardScanSummary {
  readonly objects: readonly MoodBoardObjectSummary[]
}

// ------------------------------------------------------------- detection --

/**
 * What one page's call must answer with.
 *
 * One page of a mood board is one piece: the board is built that way, a page
 * at a time, and the title above the artwork names it. So the model is asked
 * to read and judge a page, never to locate anything within it — asking a
 * vision model for a bounding box is asking for the one thing it is worst at,
 * and a wrong box is a wrong picture on the card.
 *
 * Plain on purpose, like the decoration schema: constrained decoders reject
 * patterns, bounds and length limits, so there are none. Every bound the
 * schema cannot express is clamped in code, in `sanitisePage`.
 */
export const SCAN_PAGE_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['hasObject', 'label', 'category', 'mount', 'kind', 'confidence', 'estimatedSize', 'colors', 'note'],
  properties: {
    /** False for a cover, a colour palette, a page of text — anything that is not a piece. */
    hasObject: { type: 'boolean' },
    label: { type: 'string' },
    category: { type: 'string', enum: DECOR_CATEGORIES.map((entry) => entry.id) },
    mount: { type: 'string', enum: [...MOUNT_SURFACES] },
    kind: { type: 'string', enum: [...PAGE_KINDS] },
    confidence: { type: 'number' },
    /** [width, depth, height] in metres. */
    estimatedSize: { type: 'array', items: { type: 'number' } },
    colors: { type: 'array', items: { type: 'string' } },
    /** Material, finish or dimensions the page states; empty when it states none. */
    note: { type: 'string' },
  },
}

/** A page as the sanitiser leaves it: bounded, and safe to store. Null when the page holds no piece. */
export interface DetectedPage {
  readonly label: string
  readonly category: DecorCategory
  readonly mount: MountSurface
  readonly kind: PageKind
  readonly confidence: number
  readonly estimatedSize: EstimatedSize
  readonly colors: readonly string[]
  readonly note: string | null
}

/**
 * Below this the model is not really answering, and the page is left out.
 *
 * Low on purpose. `hasObject` is what decides whether a page holds a piece;
 * confidence only says how sure the model is of what it is, and the card shows
 * that. A hesitant answer on a busy page is still worth putting in front of
 * someone who can see the picture — silently dropping it loses a real piece
 * and leaves no trace of why.
 */
export const SCAN_DEFAULT_MIN_CONFIDENCE = 0.25
/** Nothing in a venue is smaller than a teacup or larger than a marquee. */
export const SCAN_SIZE_METRES = { min: 0.02, max: 30 } as const
export const SCAN_MAX_COLORS = 3
