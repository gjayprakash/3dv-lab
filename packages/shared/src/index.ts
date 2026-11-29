/**
 * Types shared by the web client and the API.
 *
 * Only what actually crosses the wire lives here. Client-side types that carry
 * runtime objects — a `THREE.CanvasTexture`, a `File`, keyboard state — stay in
 * the web app, because they cannot be serialised and the server has no use for
 * them.
 */

// ---------------------------------------------------------------- geometry --

import type { OpeningKind } from './cleanup'
import type { AiUsageReceipt } from './aiUsage'
import type { DecorColors } from './decor'

export interface Point2D {
  readonly x: number
  readonly y: number
}

/** `[x, y, z]`, matching react-three-fiber transform props. */
export type Vector3Tuple = [number, number, number]

/**
 * A doorway in a wall, recorded where the wall was cut.
 *
 * `t` is the fraction along this path (0 at its start, 1 at its end) where
 * the opening begins; the gap runs `width` metres on from there in the path's
 * direction, and the fraction is of the whole path, not of one segment.
 *
 * Only an opening with `0 < t < 1` is a hole in a wall. `t = 0` and `t = 1`
 * are the older form, written by the cleanup pipeline when it made a doorway
 * by splitting the polyline in two and leaving a physical gap: the record went
 * on the piece whose end met the gap (`t = 1`) or whose start did (`t = 0`),
 * describing a gap that lies outside that path altogether. Both still tell
 * Walk mode where the entrance is; neither cuts anything, which is why plans
 * parsed before the editor existed render exactly as they always did.
 */
export interface WallOpening {
  readonly kind: OpeningKind
  readonly label?: string
  readonly t: number
  readonly width: number
  /**
   * Clear height of the opening in metres: wall below it is removed, wall
   * above it becomes a header.
   *
   * Optional, so a scene saved before openings were cut deserialises
   * unchanged. Absent means "whatever this kind of opening usually is" — a
   * door has a header, an arch runs to the ceiling — which
   * `wallGeometry.openingHeight` resolves.
   */
  readonly height?: number
}

/**
 * A polyline lifted out of a floor-plan PDF, to be extruded into a wall.
 * Points are in plan space: metres, Y-up, origin at the centre of the plan.
 */
export interface WallPath {
  readonly id: string
  readonly points: readonly Point2D[]
  /** Extrusion height in metres. */
  readonly height: number
  readonly closed: boolean
  /** Doorways cut from this wall; absent on plans parsed before openings were recorded. */
  readonly openings?: readonly WallOpening[]
}

// ------------------------------------------------------------------ theming --

/** A colour lifted from a mood board, or supplied by a built-in theme. */
export interface Swatch {
  readonly hex: string
  /** Share of sampled pixels this colour accounts for, 0..1. */
  readonly weight: number
}

export type SurfaceKind = 'wall' | 'floor' | 'ceiling'

/**
 * A themable venue surface. Open rather than a union: surfaces are derived from
 * the uploaded plan, so each wall run becomes `wall:<pathId>` alongside `floor`
 * and `ceiling`.
 */
export type SurfaceId = string

/** Explicitly themed surfaces only; anything absent uses its kind's default. */
export type SurfaceColors = Readonly<Record<SurfaceId, string>>

// -------------------------------------------------------------------- decor --

export * from './decor'

/** A decor item placed in the venue. */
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
  /**
   * Pinned in place: it cannot be moved, turned or resized by any path.
   *
   * For the piece that is already exactly right — the stage, the head table —
   * while chairs are being placed around it. It still renders, still selects,
   * and can still be recoloured or deleted; only the transform is refused.
   *
   * Optional, so a scene saved before locks existed deserialises unchanged.
   */
  readonly locked?: boolean
  /**
   * Set on items "Decorate with AI" placed, so they can be cleared as a group
   * without touching anything the user placed by hand. Optional so scenes
   * saved before the feature existed stay valid.
   */
  readonly aiPlaced?: boolean
}

// --------------------------------------------------------------- decorate --

export * from './decoration'
export * from './moodboardScan'
export * from './cleanup'
export * from './aiUsage'
export * from './tour'
export * from './visualise'

// --------------------------------------------------------------- floorplans --

/**
 * A floor plan in the user's library.
 *
 * Like a mood board, a plan is owned by the user rather than by a project, so
 * the same building can be laid out several times — a ceremony arrangement and
 * a reception arrangement of one hall — without re-uploading the PDF.
 *
 * What is stored is the *parsed* geometry: extracting walls from a PDF is the
 * expensive step and its result is what the venue is built from. The source PDF
 * is archived alongside it so the original drawing can still be read.
 */
/**
 * As long a name as the rename route accepts. Shared so the field a user
 * types into stops exactly where the API would refuse, rather than at a
 * number the UI guessed.
 */
export const FLOOR_PLAN_NAME_MAX = 120

export interface FloorPlanSummary {
  readonly id: string
  readonly name: string
  readonly fileName: string
  /** Line drawing of the parsed walls as a PNG, by URL into object storage. */
  readonly thumbnail: string
  readonly wallCount: number
  /** The stored walls are the model's cleaned reading; the parser's own are kept beside them. */
  readonly cleanedWithAi: boolean
  /** Metres across the plan's longest side, as parsed. */
  readonly fitSize: number
  /** Plan extents in metres at `fitSize`. */
  readonly width: number
  readonly depth: number
  readonly pageCount: number
  /** Whether the original PDF was archived; `fileUrl` is set exactly when it was. */
  readonly hasFile: boolean
  readonly fileSize: number | null
  /** The archived PDF in object storage, readable directly by the browser. */
  readonly fileUrl: string | null
  readonly createdAt: string
}

export interface FloorPlanDetail extends FloorPlanSummary {
  /** The parsed walls; the venue is extruded from these. */
  readonly wallPaths: readonly WallPath[]
  /** With `cleanedWithAi`: the walls as the parser read them, for reverting. */
  readonly sourceWallPaths: readonly WallPath[] | null
}

export interface CreateFloorPlanRequest {
  readonly name: string
  readonly fileName: string
  readonly wallPaths: readonly WallPath[]
  readonly thumbnail: string
  readonly fitSize: number
  readonly pageCount: number
  /** The source PDF, base64-encoded, so the drawing can be read back. */
  readonly file: string
  /** When `wallPaths` were cleaned by the model: the parser's own reading, kept for reverting. */
  readonly sourceWallPaths?: readonly WallPath[]
  readonly cleanedWithAi?: boolean
}

/** Restores a cleaned plan's parser walls; the thumbnail is redrawn by the client. */
export interface RevertCleanupRequest {
  readonly thumbnail?: string
}

// --------------------------------------------------------------- moodboards --

/**
 * A mood board in the user's library.
 *
 * Boards are owned by the user, not by a project: the same board is normally
 * reused across several venues, so storing a copy per project would duplicate a
 * ~70 KB raster and make "restyle everything" impossible.
 *
 * The list view returns summaries only — `thumbnail` is a downscaled JPEG small
 * enough to render a picker grid, while the full-resolution `preview` that
 * backs the wall/floor texture is fetched with the detail.
 */
/** As long a name as the rename route accepts; see FLOOR_PLAN_NAME_MAX. */
export const MOOD_BOARD_NAME_MAX = 120

export interface MoodBoardSummary {
  readonly id: string
  readonly name: string
  readonly fileName: string
  readonly swatches: readonly Swatch[]
  /** Small JPEG for grids and pickers, by URL into object storage. */
  readonly thumbnail: string
  readonly pageCount: number
  /**
   * Whether the original PDF was archived and can be opened in full.
   * False for boards uploaded before archiving existed.
   */
  /** Whether the original PDF was archived; `fileUrl` is set exactly when it was. */
  readonly hasFile: boolean
  readonly fileSize: number | null
  /** The archived PDF in object storage, readable directly by the browser. */
  readonly fileUrl: string | null
  readonly createdAt: string
}

export interface MoodBoardDetail extends MoodBoardSummary {
  /** Full-resolution page 1 as a JPEG, by URL into object storage: the texture source and what the stylist sees. */
  readonly preview: string
}

export interface CreateMoodBoardRequest {
  readonly name: string
  readonly fileName: string
  readonly swatches: readonly Swatch[]
  readonly preview: string
  readonly thumbnail: string
  readonly pageCount: number
  /** The source PDF, base64-encoded, so the whole document can be read back. */
  readonly file: string
}

// ----------------------------------------------------------------- document --

/**
 * 2 — mood boards moved to the user's library, so a scene references one by id
 *     instead of embedding a copy of its palette and raster.
 * 3 — floor plans gained a library too, and a scene records which plan it was
 *     built from. The geometry itself stays embedded; see `plan.floorPlanId`.
 */
export const SCENE_DOCUMENT_VERSION = 3

/**
 * Everything needed to rebuild a saved venue, stored as one JSONB column.
 *
 * Deliberately holds *derived* data, not source files. The parsed `wallPaths`
 * are the venue, so the plan PDF never has to be kept or re-parsed; likewise
 * the mood board is reduced to its palette and a rasterised page. That keeps a
 * project self-contained and reopening it instant.
 */
export interface SceneDocument {
  readonly version: number
  readonly plan: {
    /**
     * The library plan this venue was built from, or null for a venue whose
     * plan predates the library.
     *
     * Only a label and a picker selection: unlike the mood board, the geometry
     * below is *not* re-fetched from it. A project scales its plan to taste and
     * its decor is positioned in that plan's space, so two venues sharing a
     * source plan must still own their own copy of the walls.
     */
    readonly floorPlanId?: string | null
    /** Original upload name, shown in the UI. */
    readonly fileName: string | null
    /** Metres across the plan's longest side. */
    readonly fitSize: number
    readonly wallPaths: readonly WallPath[]
  }
  /**
   * The mood board this venue is styled from, by library id.
   *
   * A reference rather than a copy, so one board can dress several venues and
   * re-editing it is a single place. Null means the built-in themes are
   * driving the palette.
   */
  readonly moodBoardId: string | null
  /**
   * Version 1 scenes embedded the board inline. Kept readable so older
   * projects still open with their palette intact; new saves never write it.
   */
  readonly legacyMoodBoard?: {
    readonly fileName: string | null
    readonly swatches: readonly Swatch[]
    readonly preview: string | null
    readonly pageCount: number
  } | null
  readonly theme: {
    /** Built-in palette id, used while no mood board is loaded. */
    readonly activeThemeId: string
  }
  readonly surfaces: {
    readonly colors: SurfaceColors
    readonly textured: readonly SurfaceId[]
  }
  readonly decor: readonly PlacedDecor[]
}

/** A brand-new, empty scene. */
export function emptySceneDocument(activeThemeId: string): SceneDocument {
  return {
    version: SCENE_DOCUMENT_VERSION,
    plan: { floorPlanId: null, fileName: null, fitSize: 20, wallPaths: [] },
    moodBoardId: null,
    theme: { activeThemeId },
    surfaces: { colors: {}, textured: [] },
    decor: [],
  }
}

// ----------------------------------------------------------------- projects --

/** Row shown in the projects list; excludes the scene to keep the list light. */
export interface ProjectSummary {
  readonly id: string
  readonly name: string
  readonly description: string | null
  /** Counts denormalised for the card, so the list needs no scene payload. */
  readonly wallCount: number
  readonly decorCount: number
  /** What the models have cost on this project, as a decimal string; estimated until Mesh confirms. */
  readonly aiCostUsd: string
  readonly aiRequests: number
  readonly createdAt: string
  readonly updatedAt: string
}

export interface ProjectDetail extends ProjectSummary {
  readonly scene: SceneDocument
}

export interface CreateProjectRequest {
  readonly name: string
  readonly description?: string
}

export interface UpdateProjectRequest {
  readonly name?: string
  readonly description?: string
  readonly scene?: SceneDocument
}

// --------------------------------------------------------------------- auth --

export interface SignupRequest {
  readonly email: string
  readonly password: string
  readonly name: string
}

export interface LoginRequest {
  readonly email: string
  readonly password: string
}

/** The authenticated user, as returned to the client. Never includes a hash. */
/**
 * The guided tours, one per page that has one. Kept on the user rather than in
 * the browser so a tour runs once per account, not once per device; skipping
 * counts as completing, because a tour that comes back is a nag.
 */
export const TOUR_IDS = ['projects', 'studio'] as const
export type TourId = (typeof TOUR_IDS)[number]

export interface AuthUser {
  readonly id: string
  readonly email: string
  readonly name: string
  readonly createdAt: string
  /** Tours this account has finished or skipped. */
  readonly toursCompleted: readonly TourId[]
}

export interface AuthResponse {
  readonly user: AuthUser
}

/** Shape of an error body from the API. */
export interface ApiError {
  readonly statusCode: number
  readonly message: string | string[]
  readonly error?: string
  /** On a failed AI call: what the attempt still cost, so the studio can say so. */
  readonly usage?: AiUsageReceipt | null
}
export * from './palette'
