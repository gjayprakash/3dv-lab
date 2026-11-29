import type { Vector3Tuple } from '../../types'
import type { CameraPose, Easing, Shot, TourSpec } from './types'

/**
 * Where the camera is at a moment.
 *
 * One pure function of `(spec, t)`, and the only one. The live preview and the
 * offline render both call it, which is what guarantees the file matches what
 * was on screen: there is no second implementation to drift. No clock, no frame
 * counter, no state — the same `t` always gives the same pose, which is also
 * what lets a renderer step through time as fast or as slowly as it likes.
 */

/** The share of a shot spent getting up to pace, and the same again slowing down. */
const EASE_RAMP = 0.3

/** How far a shot has gone through one of its ramps, in units of the ramp. */
function shoulder(x: number): number {
  // The integral of a smoothstep, so the pace itself arrives without a kick.
  return EASE_RAMP * (x ** 3 - x ** 4 / 2)
}

const EASINGS: Record<Easing, (t: number) => number> = {
  linear: (t) => t,
  // Not the usual cubic. That one is only at its average speed twice, on the
  // way through three times it at the midpoint, and a camera on it lunges: a
  // walk averaging a strolling pace crosses the middle of the room at a run.
  // This holds a steady pace between a soft start and a soft stop, and tops out
  // at 1/(1 - EASE_RAMP) of the average instead of three times it.
  inOut: (t) => {
    const cruise = 1 - EASE_RAMP
    if (t < EASE_RAMP) return shoulder(t / EASE_RAMP) / cruise
    if (t > cruise) return (cruise - shoulder((1 - t) / EASE_RAMP)) / cruise
    return (EASE_RAMP / 2 + (t - EASE_RAMP)) / cruise
  },
  out: (t) => 1 - (1 - t) ** 3,
  in: (t) => t * t * t,
}

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value
}

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

function mixTuple(a: Vector3Tuple, b: Vector3Tuple, t: number): Vector3Tuple {
  return [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)]
}

/** The shot running at a moment, with how far into it we are. Clamped at both ends. */
export function shotAt(spec: TourSpec, seconds: number): { shot: Shot; index: number; u: number } | null {
  if (spec.shots.length === 0) return null
  let start = 0
  for (const [index, shot] of spec.shots.entries()) {
    if (seconds < start + shot.seconds || index === spec.shots.length - 1) {
      const u = shot.seconds <= 0 ? 1 : clamp01((seconds - start) / shot.seconds)
      return { shot, index, u }
    }
    start += shot.seconds
  }
  return null
}

/** The pose a shot holds at `u`, 0 to 1, before any sweep is added. */
function poseWithin(shot: Shot, eased: number): CameraPose {
  const frames = shot.keyframes
  const first = frames[0]
  if (!first) return { position: [0, 0, 0], target: [0, 0, -1], fov: 60 }
  if (frames.length === 1) return { position: first.position, target: first.target, fov: first.fov }

  // Piecewise: the easing shapes the whole shot, and the keyframes say what
  // path it takes. Easing each leg separately would stall at every keyframe.
  let low = frames[0]
  let high = frames[frames.length - 1]
  for (let i = 0; i < frames.length - 1; i += 1) {
    const a = frames[i]
    const b = frames[i + 1]
    if (!a || !b) continue
    if (eased >= a.at && eased <= b.at) { low = a; high = b; break }
  }
  if (!low || !high) return { position: first.position, target: first.target, fov: first.fov }

  const span = high.at - low.at
  const t = span <= 0 ? 0 : clamp01((eased - low.at) / span)
  return {
    position: mixTuple(low.position, high.position, t),
    target: mixTuple(low.target, high.target, t),
    fov: mix(low.fov, high.fov, t),
  }
}

/** Turns the look direction about the camera, keeping its distance and height. */
function sweep(pose: CameraPose, radians: number): CameraPose {
  if (radians === 0) return pose
  const dx = pose.target[0] - pose.position[0]
  const dz = pose.target[2] - pose.position[2]
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  return {
    position: pose.position,
    target: [
      pose.position[0] + dx * cos - dz * sin,
      pose.target[1],
      pose.position[2] + dx * sin + dz * cos,
    ],
    fov: pose.fov,
  }
}

/**
 * The camera pose at a time in seconds.
 *
 * Before the tour it holds the opening frame and after it the closing one, so a
 * renderer that overshoots by a frame gets a still rather than an exception.
 */
export function poseAt(spec: TourSpec, seconds: number): CameraPose {
  const found = shotAt(spec, Math.max(0, seconds))
  if (!found) return { position: [0, 1.6, 0], target: [0, 1.6, -1], fov: 60 }
  const { shot, u } = found
  const eased = EASINGS[shot.easing](clamp01(u))
  const pose = poseWithin(shot, eased)
  if (!shot.yawSweep) return pose
  // Out and back over the shot, so it ends facing where it started and the walk
  // carries on in the direction it was going. Swept on the eased fraction, not
  // the raw one: eased, the sweep starts and ends at a standstill like the rest
  // of the shot, where `sin` of the raw fraction leaves at full speed and the
  // head jerks the instant the walk stops.
  return sweep(pose, Math.sin(eased * Math.PI * 2) * shot.yawSweep)
}

/** Total frames a spec renders to. The renderer's loop bound, and the file's length. */
export function frameCount(spec: TourSpec): number {
  return Math.max(1, Math.round(spec.totalDuration * spec.fps))
}
