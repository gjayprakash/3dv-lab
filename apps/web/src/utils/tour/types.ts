import type { Vector3Tuple } from '../../types'

/**
 * The tour, as data.
 *
 * A declarative shot list rather than an animation: the director decides what
 * the tour is, the player decides where the camera is at a moment, and the
 * renderer turns that into frames. Because the spec is plain data, the same
 * tour drives the live preview and the exported file, and a snapshot test can
 * hold the whole thing still.
 */

export type ShotKind = 'approach' | 'walk' | 'look' | 'outro'

/** Named so a spec reads as a storyboard, and so a snapshot diff says what moved. */
export interface CameraPose {
  readonly position: Vector3Tuple
  readonly target: Vector3Tuple
  /** Vertical field of view in degrees. */
  readonly fov: number
}

export type Easing = 'linear' | 'inOut' | 'out' | 'in'

export interface Keyframe extends CameraPose {
  /** 0 to 1 within the shot. The first is always 0 and the last always 1. */
  readonly at: number
}

export interface Shot {
  readonly id: string
  readonly kind: ShotKind
  /** What the progress readout calls this, e.g. a room name. */
  readonly label: string
  readonly seconds: number
  readonly easing: Easing
  /**
   * Poses to move between. Two for a simple move; more for a path that has to
   * bend round something. Interpolated by the player, never by the renderer.
   */
  readonly keyframes: readonly Keyframe[]
  /**
   * Yaw added on top of the interpolated look direction, in radians, swept
   * over the shot. Used by `look` shots to turn on the spot.
   */
  readonly yawSweep?: number
}

export interface TourSpec {
  readonly fps: number
  readonly totalDuration: number
  readonly shots: readonly Shot[]
  /** Metres a walking camera rises and falls; zero when motion is reduced. */
  readonly bobHeight: number
}
