/**
 * The decor catalogue: what a piece is, how it mounts, how it is coloured.
 *
 * Shared because the catalogue now lives in the database and travels over the
 * wire: the API stores and serves definitions, the web app renders them, and
 * the stylist model is briefed from them. Nothing here is a runtime object —
 * a definition names a model URL or a parametric primitive; drawing it is the
 * web app's business.
 */

/**
 * Material slots shared by every decor item, so a mood-board swatch can be
 * applied without knowing which asset it is being applied to.
 */
export type DecorSlotId = 'fabricColor' | 'frameColor' | 'accentColor'

export const DECOR_SLOT_IDS: readonly DecorSlotId[] = ['fabricColor', 'frameColor', 'accentColor']

export type DecorColors = Record<DecorSlotId, string>

export type DecorCategory =
  | 'seating'
  | 'tables'
  | 'structures'
  | 'florals'
  | 'greenery'
  | 'drapery'
  | 'lighting'
  | 'flooring'
  | 'stations'
  | 'props'
  | 'other'

/** Every category with the label the library shows for it, in shelf order. */
export const DECOR_CATEGORIES: readonly { readonly id: DecorCategory; readonly label: string }[] = [
  { id: 'seating', label: 'Seating' },
  { id: 'tables', label: 'Tables' },
  { id: 'structures', label: 'Structures' },
  { id: 'florals', label: 'Florals' },
  { id: 'greenery', label: 'Greenery' },
  { id: 'drapery', label: 'Drapery' },
  { id: 'lighting', label: 'Lighting' },
  { id: 'flooring', label: 'Flooring' },
  { id: 'stations', label: 'Stations' },
  { id: 'props', label: 'Props' },
  { id: 'other', label: 'Other' },
]

/** Which surface an item is meant to sit on; drives the raycast placement. */
export type MountSurface = 'floor' | 'wall' | 'ceiling'

export const MOUNT_SURFACES: readonly MountSurface[] = ['floor', 'wall', 'ceiling']

/**
 * Parametric stand-ins the web app can draw from geometry alone. A default
 * item names one so it renders without any download and survives a broken
 * model; an uploaded item has none, and shows a placeholder box until its
 * model arrives.
 */
export type DecorPrimitiveKind =
  | 'lounge-sofa'
  | 'armchair'
  | 'dining-table'
  | 'cocktail-table'
  | 'floral-arch'
  | 'flower-wall'
  | 'pedestal-arrangement'
  | 'drape-panel'
  | 'ceiling-drape'
  | 'chandelier'
  | 'uplight'
  | 'candelabra'
  | 'carpet'
  | 'aisle-runner'
  | 'stage-riser'
  | 'round-table'
  | 'centerpiece'
  | 'dance-floor'
  | 'string-lights'
  | 'mandap'
  | 'marigold-garland'
  | 'potted-plant'
  | 'hedge-panel'
  | 'open-frame'
  | 'ring-arch'
  | 'counter'
  | 'shelf-unit'
  | 'tiered-stand'
  | 'floor-cushion'
  | 'stool'
  | 'throne'
  | 'lantern'
  | 'candle-cluster'
  | 'bowl'
  | 'vase-cluster'
  | 'fire-bowl'
  | 'sign-panel'
  | 'easel-sign'
  | 'swing'
  | 'palanquin'
  | 'parasol'
  | 'animal-statue'
  | 'drum'
  | 'pergola'
  | 'tunnel'
  | 'domed-canopy'

export const DECOR_PRIMITIVE_KINDS: readonly DecorPrimitiveKind[] = [
  'lounge-sofa',
  'armchair',
  'dining-table',
  'cocktail-table',
  'floral-arch',
  'flower-wall',
  'pedestal-arrangement',
  'drape-panel',
  'ceiling-drape',
  'chandelier',
  'uplight',
  'candelabra',
  'carpet',
  'aisle-runner',
  'stage-riser',
  'round-table',
  'centerpiece',
  'dance-floor',
  'string-lights',
  'mandap',
  'marigold-garland',
  'potted-plant',
  'hedge-panel',
  'open-frame',
  'ring-arch',
  'counter',
  'shelf-unit',
  'tiered-stand',
  'floor-cushion',
  'stool',
  'throne',
  'lantern',
  'candle-cluster',
  'bowl',
  'vase-cluster',
  'fire-bowl',
  'sign-panel',
  'easel-sign',
  'swing',
  'palanquin',
  'parasol',
  'animal-statue',
  'drum',
  'pergola',
  'tunnel',
  'domed-canopy',
]

export interface DecorSlotDefinition {
  readonly id: DecorSlotId
  readonly label: string
  readonly defaultColor: string
}

/**
 * A decor item as the catalogue describes it. Data-driven: no component
 * hard-codes an asset, it only reads these fields.
 *
 * Defaults carry `ownerId: null` and keep their slug ids, so a scene saved
 * before the catalogue moved to the database still names the same pieces.
 * Uploads carry their owner and a random id. An archived item is still
 * served by id, never in the list, so old scenes keep rendering it.
 */
export interface DecorDefinition {
  /**
   * One line saying what the piece is and where it belongs.
   *
   * The domain knowledge a name and a category cannot carry: that a mandap
   * is the hero of the room and wants a 3.6 m span, that a bar stool only
   * ever stands at a counter. The stylist reads it to choose; nothing in the
   * renderer does.
   */
  readonly description?: string
  readonly id: string
  readonly name: string
  readonly category: DecorCategory
  /** Optional GLTF. Missing or broken files fall back to `primitive`, or to a placeholder. */
  readonly modelUrl?: string
  /** The parametric stand-in, or null for an uploaded model that has none. */
  readonly primitive: DecorPrimitiveKind | null
  /** Binds a loaded model's mesh node names onto slots. */
  readonly nodeSlots?: Readonly<Record<string, DecorSlotId>>
  readonly slots: readonly DecorSlotDefinition[]
  readonly mount: MountSurface
  /** Footprint in metres, width by depth. */
  readonly footprint: readonly [number, number]
  /** Height in metres, as placed. */
  readonly height: number
  /** Multiplies the model so its native size becomes `footprint` × `height`; 1 for the defaults. */
  readonly baseScale: number
  /** Round pieces collide as circles and take chairs on a ring. */
  readonly shape?: 'round'
  /** Emits light when placed (chandeliers, uplights, candelabra). */
  readonly emitsLight?: boolean
  /**
   * True to keep this piece out of "Decorate with AI" and the presets.
   *
   * It stays in the library and can still be placed by hand — this is for a
   * piece that is fine when somebody chooses it deliberately and wrong when
   * the room reaches for it on its own, usually because the model does not
   * hold up at the size or the angle a room puts it at.
   */
  readonly manualOnly?: boolean
  /** Keywords matched against mood-board text to auto-suggest this item. */
  readonly keywords: readonly string[]
  /**
   * Who made the bundled mesh and under what licence, for the credits list.
   *
   * Absent for an upload and for a piece drawn from primitives. Present for
   * every bundled mesh, including the CC0 ones — those need no attribution,
   * but naming their authors costs nothing and keeps one list rather than two.
   */
  readonly credit?: {
    readonly license: string
    readonly authors: readonly string[]
    readonly url: string
  }
  /** A picture for the library card, when one was captured at upload. */
  readonly thumbnailUrl?: string
  readonly ownerId: string | null
  readonly archivedAt: string | null
}

/**
 * What the studio says about a model it uploads, sent as the JSON `meta`
 * field beside the `.glb` and its thumbnail in one multipart request. Sizes
 * are real metres; `baseScale` is what the client worked out to bring the
 * model's native units to them.
 */
export interface CreateDecorMeta {
  readonly name: string
  readonly category: DecorCategory
  readonly mount: MountSurface
  readonly footprint: readonly [number, number]
  readonly height: number
  readonly shape?: 'round'
  readonly emitsLight?: boolean
  readonly keywords?: readonly string[]
  readonly slots?: readonly DecorSlotDefinition[]
  readonly nodeSlots?: Readonly<Record<string, DecorSlotId>>
  readonly baseScale?: number
}

/** Owner-only edits; the model itself is not replaced, an item is re-uploaded instead. */
export interface UpdateDecorRequest {
  readonly name?: string
  readonly category?: DecorCategory
  readonly mount?: MountSurface
  readonly footprint?: readonly [number, number]
  readonly height?: number
  readonly shape?: 'round' | null
  readonly emitsLight?: boolean
  readonly keywords?: readonly string[]
  readonly slots?: readonly DecorSlotDefinition[]
  readonly nodeSlots?: Readonly<Record<string, DecorSlotId>> | null
  readonly baseScale?: number
}

/** The three slots every upload starts with; the studio's house colours are their defaults. */
export const STANDARD_SLOTS: readonly DecorSlotDefinition[] = [
  { id: 'fabricColor', label: 'Fabric', defaultColor: '#f3ece1' },
  { id: 'frameColor', label: 'Frame', defaultColor: '#c9a227' },
  { id: 'accentColor', label: 'Accent', defaultColor: '#cf6a5a' },
]

/** Which of the caller's projects have placed an item, so deleting it is an informed choice. */
export interface DecorUsage {
  readonly projectCount: number
  readonly projects: readonly { readonly id: string; readonly name: string }[]
}

/** Uploads larger than this are refused before they are read. */
export const DECOR_MODEL_MAX_BYTES = 25 * 1024 * 1024
export const DECOR_THUMBNAIL_MAX_BYTES = 1024 * 1024
