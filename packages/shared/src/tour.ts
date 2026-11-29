/**
 * What a tour needs to know that geometry cannot tell it.
 *
 * Which opening is the front door, what the rooms are called, and which order a
 * visitor would naturally see them in are judgements, not measurements. They
 * are the only part of the tour a model is asked for; every camera position is
 * arithmetic on the plan.
 *
 * Shared because the browser sends the geometry and reads the answer, and the
 * API validates it in between.
 */

export type RoomType =
  | 'entrance'
  | 'ceremony'
  | 'reception'
  | 'dining'
  | 'lounge'
  | 'bar'
  | 'service'
  | 'circulation'
  | 'other'

export const ROOM_TYPES: readonly RoomType[] = [
  'entrance', 'ceremony', 'reception', 'dining', 'lounge', 'bar', 'service', 'circulation', 'other',
]

export interface VenueRoom {
  readonly id: string
  readonly name: string
  readonly type: RoomType
  /** 0 to 1. Higher rooms are held on longer, and dressed first. */
  readonly importance: number
  /**
   * The wall this room's head should face, or null to let geometry decide.
   *
   * A judgement the heuristic cannot make: "longest frontage opposite the
   * widest door" is a guess about where a stage belongs, and a model looking
   * at the plan can simply say. Validated against the plan's own wall ids
   * before anything is pointed at it.
   */
  readonly headWallId: string | null
}

/**
 * What a model concluded about a venue, once, for everyone who needs it.
 *
 * The tour asks which opening is the front door and what order to walk the
 * rooms in; decorate asks what each room is for and which way it faces. Those
 * are the same question about the same plan, and asking twice would be paying
 * twice for a worse answer — so it is asked once, keyed on the geometry, and
 * the tour, the presets and the stylist all read it.
 */
export interface VenueAnalysis {
  /** The geometry this describes; a plan that has not changed is not asked about again. */
  readonly planHash: string
  /** The opening a guest arrives through, or null when none could be identified. */
  readonly entranceOpeningId: string | null
  readonly rooms: readonly VenueRoom[]
  /** Room ids, in the order the tour visits them. */
  readonly visitOrder: readonly string[]
  /** True when this came from the model rather than from the geometric fallback. */
  readonly fromModel: boolean
}

/** @deprecated The tour's old name for {@link VenueAnalysis}. */
export type TourSemantics = VenueAnalysis

/** One room as the browser describes it to the API. */
export interface TourRoomInput {
  readonly id: string
  readonly centre: readonly [number, number]
  readonly area: number
  /** Names of the decor standing in it, deduplicated — what the room is furnished as. */
  readonly furniture: readonly string[]
}

export interface TourOpeningInput {
  readonly id: string
  readonly rooms: readonly string[]
  readonly at: readonly [number, number]
  readonly width: number
  readonly exterior: boolean
}

export interface VenueAnalysisRequest {
  /** Identifies the plan, so an unchanged one is answered from the cache. */
  readonly planHash: string
  readonly rooms: readonly TourRoomInput[]
  readonly openings: readonly TourOpeningInput[]
  /**
   * Wall ids the model may name as a room's head. Absent on a request from
   * the tour, which has no use for them and does not gather them.
   */
  readonly walls?: readonly string[]
}

/** The schema the model is held to. Plain: constrained decoders reject bounds and patterns. */
export const VENUE_ANALYSIS_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['entranceOpeningId', 'rooms', 'visitOrder'],
  properties: {
    entranceOpeningId: { type: 'string' },
    rooms: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'name', 'type', 'importance', 'headWallId'],
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          type: { type: 'string', enum: [...ROOM_TYPES] },
          importance: { type: 'number' },
          // "" when the geometry should decide; a wall id otherwise.
          headWallId: { type: 'string' },
        },
      },
    },
    visitOrder: { type: 'array', items: { type: 'string' } },
  },
}

