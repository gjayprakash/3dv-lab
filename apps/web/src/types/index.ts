/**
 * Shared domain types.
 *
 * Coordinate conventions
 * ----------------------
 * `Point2D`   — "plan space": metres, Y-up, origin at the centre of the plan.
 *               This mirrors how a floor plan is drawn on paper.
 * World space — metres, Y-up where +Y is *height*. Plan space maps to world as
 *               `(x, y) -> (x, 0, -y)`, which is what extruding a `THREE.Shape`
 *               built in XY and then rotating it by -90 degrees about X produces.
 *               Keeping the plan in 2D until extrusion time means the parser
 *               never has to know about the 3D scene.
 */

export interface Point2D {
  readonly x: number
  readonly y: number
}

/**
 * A single polyline lifted out of the PDF, to be extruded into a wall.
 * Points are in plan space (metres). `closed` means the last point joins back
 * to the first, which is how rectangles and room outlines come out of the PDF.
 */
export interface WallPath {
  readonly id: string
  readonly points: readonly Point2D[]
  /** Extrusion height in metres. */
  readonly height: number
  readonly closed: boolean
  /** Doorways cut from this wall, as `@venue/shared` records them. */
  readonly openings?: readonly WallOpening[]
}

/** A three-component tuple, as consumed by react-three-fiber transform props. */
export type Vector3Tuple = [number, number, number]

/** `cinematic` is an automated tour; the camera is not user-driven. */
export type ViewMode = 'orbit' | 'fps' | 'cinematic'

/** Continuous movement input, polled every frame by the player controller. */
export interface MovementState {
  forward: boolean
  backward: boolean
  left: boolean
  right: boolean
  sprint: boolean
  jump: boolean
}

/** A PDF transformation matrix: `[a, b, c, d, e, f]`. */
export type Matrix2D = readonly [number, number, number, number, number, number]

import type { DetailedDetection } from '../utils/wallDetection'
import type { WallOpening } from '@venue/shared'

export interface ParsePdfOptions {
  /** 1-based page to read. Defaults to 1. */
  readonly pageNumber?: number
  /**
   * Real-world metres per PDF unit (1 PDF unit = 1/72 inch). Supply this when
   * the drawing's scale is known — e.g. a 1:50 plan is `0.0176` (0.0254/72*50).
   * When omitted the plan is auto-fitted so its longest side spans `fitSize`.
   */
  readonly metersPerUnit?: number
  /** Target size in metres for the plan's longest side when auto-fitting. */
  readonly fitSize?: number
  /** Wall height in metres applied to every extracted path. */
  readonly wallHeight?: number
  /** Segments shorter than this (metres) are dropped as hatching/annotation noise. */
  readonly minSegmentLength?: number
  /**
   * Also return every candidate path with the detector's verdict, and render
   * page 1 to an image — what a second opinion on the walls needs to see.
   */
  readonly detailed?: boolean
  /**
   * Flatten Bezier curves into line segments. Off by default: in a floor plan
   * the dominant curves are door-swing arcs, which should not become walls.
   */
  readonly includeCurves?: boolean
}

/** Summary of a parse, surfaced in the uploader UI. */
export interface ParseResult {
  readonly paths: WallPath[]
  readonly pageCount: number
  /** Plan extents in metres, after scaling. */
  readonly size: { readonly width: number; readonly depth: number }
  /** Metres per PDF unit actually used (resolved or auto-fitted). */
  readonly scale: number
  /**
   * Where the scale came from: the caller, the drawing's own dimension labels,
   * or fitting the longest side to `fitSize`. Absent on a plan loaded from the
   * library, whose walls are already in metres.
   */
  readonly scaleSource?: 'given' | 'dimensions' | 'fit'
  /** Doorways cut out of the walls where the drawing marked a door. */
  readonly openings?: number
  /** With `detailed`: every painted path and what became of it. */
  readonly detection?: DetailedDetection
  /** With `detailed`, in a browser: page 1 as a PNG data URL, ~1200 px on its long side. */
  readonly pageImage?: string
  /** Maps page units to pixels of `pageImage`. */
  readonly pageTransform?: Matrix2D
}
