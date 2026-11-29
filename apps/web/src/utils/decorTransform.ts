/**
 * The arithmetic of transforming a placed item.
 *
 * Kept out of the components so both the gizmo and the toolbar agree about
 * what a scale of 1.37 rounds to and what 4.2 radians is in degrees, and so
 * the rules can be tested without a renderer.
 */

/** Smallest and largest an item may be scaled to. */
export const MIN_SCALE = 0.25
export const MAX_SCALE = 4
/** Scale steps, matching the 0.05 m translation snap in feel. */
export const SCALE_STEP = 0.05

/**
 * A scale the room can have, snapped to a step a person would choose.
 *
 * Uniform by construction: `PlacedDecor.scale` is one number, so there is no
 * axis to disagree about. A chair that goes briefly oblong and snaps back
 * looks broken, which is why the gizmo takes a single figure from the drag
 * rather than three.
 */
export function cleanScale(value: number): number {
  if (!Number.isFinite(value)) return 1
  const stepped = Math.round(value / SCALE_STEP) * SCALE_STEP
  const clamped = Math.min(MAX_SCALE, Math.max(MIN_SCALE, stepped))
  // Binary fractions of 0.05 do not land on round decimals; two places is
  // below what anybody can see and keeps the readout honest.
  return Math.round(clamped * 100) / 100
}

/**
 * One figure from a three-axis scale handle.
 *
 * `TransformControls` in scale mode moves whichever axis was grabbed, so the
 * object arrives with an uneven scale. The axis that moved furthest from where
 * it started is the one the hand meant; the other two are noise.
 */
export function dominantScale(from: number, x: number, y: number, z: number): number {
  let best = from
  let moved = 0
  for (const axis of [x, y, z]) {
    const away = Math.abs(axis - from)
    if (away > moved) {
      moved = away
      best = axis
    }
  }
  return cleanScale(best)
}

/** Radians to whole-ish degrees, which is the only form a person should see. */
export function toDegrees(radians: number): number {
  const degrees = (radians * 180) / Math.PI
  // Normalised to 0..360 so a turn never reads as -270.
  const wrapped = ((degrees % 360) + 360) % 360
  return Math.round(wrapped * 10) / 10
}

/** Degrees back to radians, for a typed-in figure. */
export function fromDegrees(degrees: number): number {
  if (!Number.isFinite(degrees)) return 0
  return (degrees * Math.PI) / 180
}

/**
 * How far a gizmo handle reaches from the object's centre, in screen pixels.
 *
 * Small enough to sit inside the selection toolbar's world and large enough to
 * grab without aiming. Prompt 14 asked for grabbable handles and `size={1.6}`
 * overshot to a 205 px reach — arrows past the toolbar and off the frame,
 * which is its own kind of occlusion.
 */
export const GIZMO_REACH_PX = 78

/**
 * `TransformControls.size` for a given viewport, so the reach above is what
 * actually lands on screen.
 *
 * The gizmo was never a fixed world size — three.js already rescales it by
 * camera distance each frame. What `size` sets is how big that constant is,
 * and it sets it in no units at all. This turns it back into the pixel figure
 * it was standing in for.
 *
 * three.js scales each handle by `distance · min(1.9·tan(fov/2)/zoom, 7) / 4 ·
 * size`, and the translate arrow's tip sits 0.6 local units out. At distance
 * `d` a metre covers `H / (2·d·tan(fov/2))` pixels, so
 *
 *     reach = 0.6 · 1.9 · size · H / 8
 *
 * — the distance and the field of view both cancel, which is why one number
 * holds for every camera.
 */
const REACH_PER_SIZE = (0.6 * 1.9) / 8

export function gizmoSizeFor(viewportHeight: number, reachPx = GIZMO_REACH_PX): number {
  if (!(viewportHeight > 0)) return 1
  return reachPx / (REACH_PER_SIZE * viewportHeight)
}
