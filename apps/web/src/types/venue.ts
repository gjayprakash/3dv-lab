import type * as THREE from 'three'
import type { DecorColors } from '@venue/shared'
import type { Vector3Tuple } from './index'

/**
 * Venue Theme Decorator domain types.
 *
 * Kept separate from the floor-plan types: the two modes share a project and a
 * few utilities, but nothing in their data models overlaps.
 */

/** A colour lifted from the uploaded mood board. */
export interface Swatch {
  readonly hex: string
  /** Share of sampled pixels this colour accounts for, 0..1. */
  readonly weight: number
}

/** What kind of venue surface something is; drives defaults and placement. */
export type SurfaceKind = 'wall' | 'floor' | 'ceiling'

/**
 * A themable surface of the venue.
 *
 * Not a closed union, because the venue is generated from the uploaded floor
 * plan rather than being a fixed room: every parsed wall run becomes its own
 * surface (`wall:<pathId>`), alongside `floor` and `ceiling`. See
 * `utils/venueSurfaces.ts`.
 */
export type SurfaceId = string

export interface SurfaceMeta {
  readonly id: SurfaceId
  readonly kind: SurfaceKind
  readonly label: string
  readonly defaultColor: string
}

/**
 * Explicitly themed surfaces only. Anything absent falls back to its kind's
 * default, so the map does not need rebuilding when a new plan is loaded.
 */
export type SurfaceColors = Readonly<Record<SurfaceId, string>>

/**
 * The catalogue types live in the shared package now that the catalogue is
 * served by the API; re-exported here so the studio's imports read as before.
 */
export type {
  DecorCategory,
  DecorColors,
  DecorDefinition,
  DecorPrimitiveKind,
  DecorSlotDefinition,
  DecorSlotId,
  MountSurface,
} from '@venue/shared'
export { DECOR_SLOT_IDS } from '@venue/shared'

/** A decor item placed inside the venue. */
export interface PlacedDecor {
  readonly id: string
  readonly decorId: string
  readonly name: string
  readonly position: Vector3Tuple
  /** Yaw in radians. */
  readonly rotationY: number
  readonly scale: number
  readonly visible: boolean
  readonly colors: DecorColors
  /** Point-light intensity for emissive items; 0 disables the light. */
  readonly lightIntensity: number
  /** Placed by "Decorate with AI"; see the shared type for why it is optional. */
  readonly aiPlaced?: boolean
  /** Pinned in place; see the shared type. Optional, so old scenes still parse. */
  readonly locked?: boolean
}

export type MoodBoardStatus = 'empty' | 'loading' | 'ready' | 'error'

/** Everything derived from the uploaded mood board PDF. */
export interface MoodBoardState {
  readonly status: MoodBoardStatus
  /** Library id of the applied board; null when presets drive the palette. */
  readonly id: string | null
  readonly fileName: string | null
  readonly pageCount: number
  readonly swatches: readonly Swatch[]
  /** Page 1 raster, usable as a wall/floor texture. */
  readonly texture: THREE.CanvasTexture | null
  /** Data URL of the rendered page, for the sidebar thumbnail. */
  readonly preview: string | null
  /** Decor ids suggested by keywords found in the PDF's text layer. */
  readonly suggestedDecorIds: readonly string[]
  readonly error: string | null
  /** True when `swatches` are the built-in defaults, not extracted. */
  readonly usingFallbackPalette: boolean
}

