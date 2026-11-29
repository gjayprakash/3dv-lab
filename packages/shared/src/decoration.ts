/**
 * "Decorate with AI": the contract between the studio, the API and the model.
 *
 * The rule the whole feature rests on: **the model decides taste, deterministic
 * code decides geometry.** Nothing here carries a coordinate. The model sees a
 * `RoomBrief` — the plan's walls, its most open axis, its palette, the
 * catalogue it may draw from — and answers with a `DecorationPlan` made of
 * zones and rules: "rows of ceremony chairs facing the focal wall", "a grid of
 * chandeliers". Pure client functions then expand each zone into ordinary
 * `PlacedDecor` items and a validator drops anything that intersects a wall or
 * another item.
 *
 * That split is what keeps the result editable. Every placed item is a normal
 * `PlacedDecor`, so selecting, moving, recolouring and deleting keep working
 * with no changes; and it keeps the model honest — it cannot put a table in a
 * wall, because it never says where a table goes.
 */

import type { AiUsageReceipt } from './aiUsage'
import type { DecorCategory, DecorSlotId, MountSurface } from './decor'
import type { RoomType } from './tour'

export type DecorateLayout = 'ceremony' | 'reception' | 'cocktail' | 'ceremony-reception'
export type DecorateDensity = 'minimal' | 'balanced' | 'lavish'

/**
 * Catalogue fields the planner needs.
 *
 * Sent by the client with every request rather than duplicated on the server:
 * the catalogue lives in the web app and changes with it, and the API should
 * not need redeploying to learn about a new chair.
 */
export interface DecorCatalogueEntry {
  readonly id: string
  readonly name: string
  readonly category: DecorCategory
  readonly mount: MountSurface
  /** Metres, width by depth. */
  readonly footprint: readonly [number, number]
  /**
   * Metres. What a stylist means by a low table or a tall lamp, and the only
   * way to tell a coffee table from a highboy — their footprints are alike.
   */
  readonly height: number
  /** What the piece is called in other words, for matching a brief's language. */
  readonly keywords: readonly string[]
  /**
   * One line on what the piece is and where it belongs.
   *
   * The domain knowledge the numbers cannot carry, and the difference between
   * a stylist choosing a piece and one picking a name off a list.
   */
  readonly description?: string
  /**
   * Round pieces are validated as circles and seated on a ring. Absent means
   * rectangular. A round table stored as its bounding square has corners it
   * does not have, and they collide with the diagonal chairs.
   */
  readonly shape?: 'round'
  readonly slots: readonly DecorSlotId[]
  readonly emitsLight: boolean
}

/** One wall run reduced to its endpoints, in plan space (metres, Y-up). */
export interface BriefWall {
  readonly id: string
  readonly ax: number
  readonly ay: number
  readonly bx: number
  readonly by: number
}

/**
 * One room of the plan, as the model is told about it.
 *
 * Enough to choose what a room is *for* — a 12 m² space off the hall with one
 * 0.9 m door is a vestibule, a 60 m² one through a 3 m archway is where dinner
 * goes — and nothing it could use to say where a table stands.
 */
export interface BriefRoom {
  readonly id: string
  readonly areaM2: number
  readonly widthM: number
  readonly depthM: number
  /** Longest side over shortest — tells a corridor from a hall. */
  readonly aspect: number
  /** True for the room the focal wall and the stage belong to. */
  readonly isMain: boolean
  /** Ids of the rooms, and `'outside'`, this one opens onto. */
  readonly connectsTo: readonly string[]
  /** Widest opening in metres: 3 m is an archway, 0.9 m is a door. */
  readonly widestDoorM: number
  /**
   * What the venue analysis called this room, when one has been made for the
   * plan. The stylist reads it rather than typing the room over again.
   */
  readonly type?: RoomType
  readonly name?: string
}

/** Everything the model is allowed to know about the room. */
/** One piece the mood board scan found, as the stylist reads it. */
export interface BriefBoardObject {
  readonly label: string
  readonly category: DecorCategory
  readonly mount: MountSurface
  readonly colors: readonly string[]
  /** Material or finish the page stated, when it stated one. */
  readonly note: string | null
}

/** Most board objects worth sending; past this the list is noise, not signal. */
export const MAX_BOARD_OBJECTS = 30

export interface RoomBrief {
  /** World-space extents, as `planBounds` reports them (z is negated plan y). */
  readonly bounds: {
    readonly minX: number
    readonly maxX: number
    readonly minZ: number
    readonly maxZ: number
  }
  readonly walls: readonly BriefWall[]
  /**
   * The longest open line through the most open point of the plan — the same
   * point Walk mode spawns at. Yaw is radians about Y, in the camera's
   * convention; `length` is the clear distance along that line.
   */
  readonly axis: {
    readonly x: number
    readonly y: number
    readonly yaw: number
    readonly length: number
  }
  /** Largest axis-aligned open rectangle, in plan space, metres. */
  readonly openRect: {
    readonly x: number
    readonly y: number
    readonly width: number
    readonly depth: number
  }
  readonly palette: readonly { readonly hex: string; readonly weight: number }[]
  /** Mood board page 1 as a JPEG data URL, or null when a preset theme is active. */
  readonly moodBoardImage: string | null
  /**
   * The parsed plan drawn as a JPEG data URL: rooms filled and labelled with
   * the ids used in `zone.room`, openings marked, head walls outlined.
   *
   * The venue as the expander has it, not as the PDF drew it, so the stylist
   * and the code are looking at the same room. Null where nothing can draw —
   * a node replay, a browser that refused a canvas.
   */
  readonly planImage: string | null
  /**
   * What the scanner read off the board's pages, when the board has been
   * scanned. A page of pixels carries mood and palette; this carries the
   * pieces, which is what the stylist is actually choosing between.
   */
  readonly boardObjects: readonly BriefBoardObject[]
  readonly catalogue: readonly DecorCatalogueEntry[]
  /**
   * Every room in the plan, main first and then by descending area, so a
   * payload cut short still carries the ones that matter.
   */
  readonly rooms: readonly BriefRoom[]
  /**
   * The room in words a stylist uses. This is all the geometry the model is
   * sent: it chooses pieces and colours, and has no use for wall coordinates —
   * sending them was paying for tokens it could not act on.
   */
  readonly summary: {
    readonly areaM2: number
    readonly widthM: number
    readonly depthM: number
    /**
     * Enclosed spaces beyond the main hall — side rooms, a vestibule.
     * @deprecated Read `rooms.length - 1`; kept so older presets still parse.
     */
    readonly sideRooms: number
  }
}

export interface DecorateRequest {
  readonly brief: RoomBrief
  readonly layout: DecorateLayout
  readonly density: DecorateDensity
  readonly notes?: string
  /** Varies the result for "Try another" and defeats gateway caching. */
  readonly seed: number
  /**
   * The plan already dressing the room — the preset the user chose, or the
   * last refinement. The model is asked to make it richer, not to start over,
   * and the client keeps every one of its zones whatever the model says.
   */
  readonly base?: DecorationPlan
  /** The open project, so the call's cost is filed under it. */
  readonly projectId?: string
}

/** The stylist's plan, with what asking for it cost. */
export interface DecorateResponse {
  readonly plan: DecorationPlan
  /** Null only when the usage row could not be written; the plan is unaffected. */
  readonly usage: AiUsageReceipt | null
}

/**
 * A dressing the stylist designed from a mood board, saved so it can be
 * applied to any floor plan again without a model call. Zones carry no
 * coordinates, so one preset dresses any room; the model is paid once per
 * preset rather than once per project.
 */
export interface DecorPreset {
  readonly id: string
  readonly moodBoardId: string
  readonly name: string
  readonly tagline: string
  readonly layout: DecorateLayout
  readonly plan: DecorationPlan
  readonly createdAt: string
}

/** Asks the stylist to design a preset for a board; the answer is saved under it. */
export interface GeneratePresetRequest extends DecorateRequest {
  readonly moodBoardId: string
  /** Optional; the plan's own style name otherwise. */
  readonly name?: string
}

export type ZoneType =
  | 'stage'
  | 'focal'
  | 'aisle'
  | 'rows'
  | 'danceFloor'
  | 'tableGrid'
  | 'perimeter'
  | 'ceilingGrid'
  | 'lounge'
  | 'accent'
  /** Seated dining: long tables in runs, as against `tableGrid`'s scattered rounds. */
  | 'dining'
  /** A run of food stations along a wall, with service floor kept clear in front. */
  | 'buffet'
  /** A bar: counter, back shelf, stools. */
  | 'bar'
  /** Band, DJ or sangeet performers, beside the main stage and never in front of it. */
  | 'musicStage'
  /** Several lounge groups; `lounge` is the same thing, once. */
  | 'loungeCluster'
  /** The arrival moment, built around the room's own doorway. */
  | 'entrance'
  /** A dressed path from the way in toward the head of the room. */
  | 'walkway'
  /** A backdrop to be photographed against, with floor kept clear in front. */
  | 'photoOp'
  /** Planters, palms and hedges in the corners and along the undressed walls. */
  | 'greenery'

export type ZoneAnchor = 'corner' | 'entrance' | 'beside-focal'

export interface ZoneColors {
  readonly fabricColor: string
  readonly frameColor: string
  readonly accentColor: string
}

/**
 * One rule in a plan. What it means is up to the expander for its `type`; the
 * model only chooses the type, the item, the colours and the amount.
 */
export interface Zone {
  readonly type: ZoneType
  readonly decorId: string
  /**
   * Secondary item: chairs around each table in a `tableGrid`, the backdrop
   * behind a `stage`.
   */
  readonly companionDecorId?: string
  /** For `tableGrid`: a floral set on every table, at table height. */
  readonly centerpieceDecorId?: string
  /**
   * How many. Left unset — or `0` on the wire — the room decides from its own
   * floor area and the requested density, which is usually the better answer.
   */
  readonly count?: number
  /** Metres between items, where the type has a notion of it. */
  readonly spacing?: number
  readonly colors: ZoneColors
  readonly lightIntensity?: number
  /** For `accent`: where the single item goes. */
  readonly anchor?: ZoneAnchor
  /**
   * Which room from the brief this zone dresses. Absent or `""` means the main
   * room, `"all"` means every room. This is the whole of the model's say over
   * where something goes: it may name a room, never a coordinate.
   */
  readonly room?: string
}

export interface DecorationPlan {
  /** Two to four evocative words. */
  readonly styleName: string
  /** One sentence. */
  readonly rationale: string
  /** A wall id from the brief, or "auto" for the wall the axis faces. */
  readonly focalWall: string
  readonly surfaces: {
    readonly floor: string
    readonly ceiling: string
    readonly walls: string
    readonly focalWall: string
    /** Paint the focal wall with the mood board image instead of a colour. */
    readonly textureFocalWall: boolean
  }
  readonly zones: readonly Zone[]
}

/**
 * Upper bound on *requested* major pieces per density — tables, lights,
 * florals a plan names a count for. Chairs and centrepieces ride along with
 * their tables and are not counted: a lavish hall of twenty tables seats a
 * hundred and sixty, and that is the point of lavish.
 */
export const DENSITY_CAPS: Readonly<Record<DecorateDensity, number>> = {
  minimal: 20,
  balanced: 60,
  lavish: 140,
}

/**
 * How much of the placeable floor a density fills when a zone leaves its
 * count to the room. Quantity comes from geometry, not from the model — a
 * model guessing "eight tables" cannot know the hall seats twenty.
 */
export const DENSITY_FILL: Readonly<Record<DecorateDensity, number>> = {
  minimal: 0.35,
  balanced: 0.6,
  lavish: 0.9,
}

/**
 * Most zones one room may carry, and most a whole plan may.
 *
 * Per room rather than per plan, because a rich main hall would otherwise
 * spend the entire budget and leave the side rooms bare — which is the very
 * thing rooms were added to fix.
 */
export const MAX_ZONES = 12
export const MAX_PLAN_ZONES = 40

/**
 * The wedding every venue is dressed for.
 *
 * The studio styles Indian weddings: reds and maroons, marigold and saffron,
 * gold on every frame, magenta, royal blue and peacock as accents, ivory and
 * cream underneath. These are the colours a plan falls back to when a palette
 * or a model offers something the room must not have — chiefly black, which
 * has no place at a wedding and reads as a hole in the render.
 */
export const WEDDING_COLOURS = {
  maroon: '#7a1f2b',
  red: '#b3202c',
  marigold: '#f2a52b',
  saffron: '#e8781c',
  gold: '#c9a227',
  antiqueGold: '#9a7b2f',
  magenta: '#b5286e',
  rosePink: '#d9488a',
  royalBlue: '#1f3a93',
  peacock: '#0f7c7c',
  emerald: '#1d6b47',
  leaf: '#4f7a3a',
  ivory: '#f6efe3',
  cream: '#f3e3c3',
  blush: '#f2c9c2',
} as const

/** Colours with less relative luminance than this render as black. */
export const NEAR_BLACK = 0.17

/** Where a colour is used, which decides what replaces it if it is too dark. */
export type ColourRole = 'fabric' | 'frame' | 'accent' | 'floor' | 'wall' | 'ceiling'

const NEAR_BLACK_REPLACEMENT: Readonly<Record<ColourRole, string>> = {
  fabric: WEDDING_COLOURS.maroon,
  frame: WEDDING_COLOURS.antiqueGold,
  accent: WEDDING_COLOURS.marigold,
  floor: WEDDING_COLOURS.maroon,
  wall: WEDDING_COLOURS.cream,
  ceiling: WEDDING_COLOURS.ivory,
}

/** Relative luminance of a `#rrggbb` colour, 0 (black) to 1 (white). */
export function relativeLuminance(hex: string): number {
  const value = Number.parseInt(hex.slice(1), 16)
  if (!Number.isFinite(value)) return 0
  const r = ((value >> 16) & 255) / 255
  const g = ((value >> 8) & 255) / 255
  const b = (value & 255) / 255
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** `hex` unless it is near-black, in which case the wedding colour for its role. */
export function noBlack(hex: string, role: ColourRole): string {
  return relativeLuminance(hex) < NEAR_BLACK ? NEAR_BLACK_REPLACEMENT[role] : hex
}

/**
 * Colours a couple names in their notes, as the hex the model paints with.
 *
 * The house style has no black and snaps every colour to the palette, which
 * is right until someone types "white and black" — then the words are the
 * brief. Reading them here, with a fixed list rather than a model, keeps
 * "what did they ask for" deterministic on both the API and the client.
 * Two-word names come first so "royal blue" is never read as "blue".
 */
export const NAMED_COLOURS: Readonly<Record<string, string>> = {
  'royal blue': '#2e4bd1',
  'sky blue': '#87ceeb',
  'navy blue': '#1b2a4a',
  'rose gold': '#b76e79',
  'hot pink': '#d81b7a',
  'off white': '#f4f1ea',
  'dusty rose': '#c9a0a0',
  'forest green': '#1f5f3a',
  'emerald green': '#0e8a5f',
  'sage green': '#9caf88',
  white: '#ffffff',
  ivory: '#f6efe3',
  cream: '#f3e3c3',
  champagne: '#f1e2c4',
  beige: '#e5d3b3',
  sand: '#d9c39a',
  black: '#111111',
  charcoal: '#2b2b2b',
  grey: '#9a9a9a',
  gray: '#9a9a9a',
  silver: '#c0c0c0',
  gold: '#c9a227',
  copper: '#b87333',
  bronze: '#a57c4c',
  red: '#b3202c',
  maroon: '#7a1f2b',
  burgundy: '#7b1e3a',
  wine: '#722f37',
  crimson: '#b3202c',
  pink: '#f4a6c1',
  blush: '#f2c9c2',
  magenta: '#b5286e',
  fuchsia: '#c8107e',
  coral: '#ff7f50',
  peach: '#f7c9a8',
  orange: '#f28c28',
  marigold: '#f2a52b',
  saffron: '#e8781c',
  mustard: '#d4a017',
  yellow: '#f5d547',
  green: '#2e7d4f',
  emerald: '#1d6b47',
  sage: '#9caf88',
  olive: '#6b7a3a',
  mint: '#a8e6cf',
  teal: '#0f7c7c',
  turquoise: '#30d5c8',
  peacock: '#0f7c7c',
  blue: '#1f3a93',
  navy: '#1b2a4a',
  purple: '#6a3d9a',
  lavender: '#b89ad9',
  lilac: '#c8a2c8',
  plum: '#5b2a5e',
  violet: '#7f4fbf',
  brown: '#6b4a2b',
  chocolate: '#4b2e1e',
  terracotta: '#c8553d',
}

export interface RequestedColour {
  readonly name: string
  readonly hex: string
}

const COLOUR_WORDS = new RegExp(
  `\\b(${Object.keys(NAMED_COLOURS)
    .sort((a, b) => b.length - a.length)
    .map((name) => name.replace(' ', '[\\s-]'))
    .join('|')})\\b`,
  'gi',
)

/** The colours the notes name, in the order named, each once. */
export function coloursNamed(notes: string | undefined): RequestedColour[] {
  if (!notes) return []
  const out: RequestedColour[] = []
  for (const match of notes.matchAll(COLOUR_WORDS)) {
    const name = (match[1] ?? '').toLowerCase().replace(/[\s-]+/g, ' ')
    const hex = NAMED_COLOURS[name]
    if (hex && !out.some((entry) => entry.hex === hex)) out.push({ name, hex })
  }
  return out
}

/**
 * Whether the notes name a colour the no-black gate would otherwise replace —
 * black, charcoal, but also navy or chocolate, which are dark enough to read
 * as black in the render. The one case the gate stands down.
 */
export function asksForBlack(notes: string | undefined): boolean {
  return coloursNamed(notes).some((colour) => relativeLuminance(colour.hex) < NEAR_BLACK)
}

/**
 * The same plan with every near-black colour replaced; the last gate before a
 * plan is placed. `keepBlack` opens it, for the couple who asked for black.
 */
export function withoutBlack(plan: DecorationPlan, keepBlack = false): DecorationPlan {
  if (keepBlack) return plan
  return {
    ...plan,
    surfaces: {
      ...plan.surfaces,
      floor: noBlack(plan.surfaces.floor, 'floor'),
      ceiling: noBlack(plan.surfaces.ceiling, 'ceiling'),
      walls: noBlack(plan.surfaces.walls, 'wall'),
      focalWall: noBlack(plan.surfaces.focalWall, 'accent'),
    },
    zones: plan.zones.map((zone) => ({
      ...zone,
      colors: {
        fabricColor: noBlack(zone.colors.fabricColor, 'fabric'),
        frameColor: noBlack(zone.colors.frameColor, 'frame'),
        accentColor: noBlack(zone.colors.accentColor, 'accent'),
      },
    })),
  }
}

/**
 * JSON Schema for `DecorationPlan`, as sent to the model.
 *
 * Deliberately plain. Gemini compiles a response schema into a decoding
 * grammar and rejects one with "too many states": regex `pattern`s, numeric
 * `minimum`/`maximum`, string length limits, `maxItems` and `["type", "null"]`
 * unions all blow it up, and the first draft had every one of them. So there
 * are no patterns, no bounds and no unions here. Optional fields are present
 * with a sentinel instead — `""` for no companion, `0` for "use the default"
 * count, spacing or light, `"none"` for no anchor — and the API maps sentinels
 * back to `undefined`. Every constraint that was removed is re-checked in code
 * on the way out: hexes are snapped to the palette, ids to the catalogue,
 * counts to the density cap, the zone list to `MAX_ZONES`.
 */
export const DECORATION_PLAN_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['styleName', 'rationale', 'focalWall', 'surfaces', 'zones'],
  properties: {
    styleName: { type: 'string' },
    rationale: { type: 'string' },
    focalWall: { type: 'string' },
    surfaces: {
      type: 'object',
      additionalProperties: false,
      required: ['floor', 'ceiling', 'walls', 'focalWall', 'textureFocalWall'],
      properties: {
        floor: { type: 'string' },
        ceiling: { type: 'string' },
        walls: { type: 'string' },
        focalWall: { type: 'string' },
        textureFocalWall: { type: 'boolean' },
      },
    },
    zones: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'type',
          'decorId',
          'companionDecorId',
          'centerpieceDecorId',
          'count',
          'spacing',
          'colors',
          'lightIntensity',
          'anchor',
          'room',
        ],
        properties: {
          type: {
            type: 'string',
            enum: [
              'stage',
              'focal',
              'aisle',
              'rows',
              'danceFloor',
              'tableGrid',
              'perimeter',
              'ceilingGrid',
              'lounge',
              'accent',
              'dining',
              'buffet',
              'bar',
              'musicStage',
              'loungeCluster',
              'entrance',
              'walkway',
              'photoOp',
              'greenery',
            ],
          },
          decorId: { type: 'string' },
          companionDecorId: { type: 'string' },
          centerpieceDecorId: { type: 'string' },
          count: { type: 'integer' },
          spacing: { type: 'number' },
          colors: {
            type: 'object',
            additionalProperties: false,
            required: ['fabricColor', 'frameColor', 'accentColor'],
            properties: {
              fabricColor: { type: 'string' },
              frameColor: { type: 'string' },
              accentColor: { type: 'string' },
            },
          },
          lightIntensity: { type: 'number' },
          anchor: { type: 'string', enum: ['corner', 'entrance', 'beside-focal', 'none'] },
          room: { type: 'string' },
        },
      },
    },
  },
}
