import type { Vector3Tuple, WallPath } from '../types'
import type { PlanBounds } from './wallGeometry'

/**
 * Builds a guided camera tour from the parsed floor plan.
 *
 * The tour is a list of *shots* with hard cuts between them, not one continuous
 * flight path. That is a deliberate choice: a single curve threaded through a
 * building's corners inevitably passes through its walls, and dodging them
 * needs real pathfinding. Cutting between framed shots avoids the problem
 * entirely and reads as more considered — which is how architectural
 * walkthroughs are actually cut.
 */

export interface TourShot {
  readonly id: string
  readonly label: string
  /** Camera start and end; the shot eases between them. */
  readonly from: Vector3Tuple
  readonly to: Vector3Tuple
  /** Look-at target start and end, eased in step with the camera. */
  readonly lookFrom: Vector3Tuple
  readonly lookTo: Vector3Tuple
  readonly seconds: number
}

/** Eye height for interior shots, in metres. */
const EYE_HEIGHT = 1.65
/** Corners closer together than this are treated as one. */
const CORNER_MERGE_DISTANCE = 1.2
/** Upper bound on corner shots, so a detailed plan does not run for an hour. */
const MAX_CORNER_SHOTS = 12

interface Corner {
  readonly x: number
  readonly z: number
}

function distance(a: Corner, b: Corner): number {
  return Math.hypot(a.x - b.x, a.z - b.z)
}

/** Every wall vertex in world space, with near-duplicates merged. */
function collectCorners(wallPaths: readonly WallPath[]): Corner[] {
  const corners: Corner[] = []
  for (const path of wallPaths) {
    for (const point of path.points) {
      // Plan y maps to world -z.
      const candidate: Corner = { x: point.x, z: -point.y }
      if (corners.every((existing) => distance(existing, candidate) > CORNER_MERGE_DISTANCE)) {
        corners.push(candidate)
      }
    }
  }
  return corners
}

/**
 * Farthest-point sampling: repeatedly take the corner furthest from everything
 * already chosen. Picking the first N in parse order would cluster the tour in
 * whichever room the CAD operator drew first.
 */
function spreadSample(corners: readonly Corner[], limit: number): Corner[] {
  if (corners.length <= limit) return [...corners]
  const first = corners[0]
  if (!first) return []

  const chosen: Corner[] = [first]
  while (chosen.length < limit) {
    let best: Corner | null = null
    let bestDistance = -1
    for (const candidate of corners) {
      if (chosen.includes(candidate)) continue
      const nearest = Math.min(...chosen.map((picked) => distance(picked, candidate)))
      if (nearest > bestDistance) {
        bestDistance = nearest
        best = candidate
      }
    }
    if (!best) break
    chosen.push(best)
  }
  return chosen
}

/** Orders corners by angle about the centre, so the tour walks the room round. */
function orderClockwise(corners: readonly Corner[], center: Corner): Corner[] {
  return [...corners].sort(
    (a, b) =>
      Math.atan2(a.z - center.z, a.x - center.x) - Math.atan2(b.z - center.z, b.x - center.x),
  )
}

export function buildTour(
  wallPaths: readonly WallPath[],
  bounds: PlanBounds | null,
): TourShot[] {
  if (!bounds || wallPaths.length === 0) return []

  const center: Corner = { x: bounds.centerX, z: bounds.centerZ }
  const reach = Math.max(bounds.width, bounds.depth)
  const height = bounds.height

  const corners = orderClockwise(
    spreadSample(collectCorners(wallPaths), MAX_CORNER_SHOTS),
    center,
  )

  const shots: TourShot[] = []

  // 1. Establishing: a slow high arc across the front of the building.
  const arcRadius = reach * 0.95
  const arcHeight = reach * 0.55
  shots.push({
    id: 'establish',
    label: 'The venue',
    from: [center.x - arcRadius * 0.8, arcHeight, center.z + arcRadius * 0.7],
    to: [center.x + arcRadius * 0.8, arcHeight * 0.85, center.z + arcRadius * 0.7],
    lookFrom: [center.x, height * 0.3, center.z],
    lookTo: [center.x, height * 0.3, center.z],
    seconds: 7,
  })

  // 2. Overhead: straight down, drifting, so the whole layout reads at once.
  shots.push({
    id: 'plan',
    label: 'Layout',
    from: [center.x - reach * 0.12, reach * 1.05, center.z + reach * 0.12],
    to: [center.x + reach * 0.12, reach * 0.92, center.z - reach * 0.12],
    lookFrom: [center.x, 0, center.z],
    lookTo: [center.x, 0, center.z],
    seconds: 6,
  })

  // 3. One shot per corner, from above.
  //
  // Eye level is tempting but unreliable: a "corner" here is a wall vertex, and
  // without room detection there is no way to know which side of it is open
  // floor and which is solid wall — half the shots end up framing a blank
  // surface or sitting inside geometry. Looking down from above wall height is
  // always unobstructed (the ceiling is single-sided and culls from above),
  // shows the corner *and* the decor around it, and is how architectural
  // flythroughs are shot anyway.
  // A steep, near-overhead angle is what makes these shots reliable. The
  // camera-to-target line has to clear any wall standing between them, and at a
  // shallow angle it does not: the inward ray from a corner towards the middle
  // of the building usually crosses at least one interior wall. Roughly 70
  // 65 degrees down over a short horizontal offset keeps the corner, its two
  // walls, and the floor around it all in frame and unobstructed.
  const camHeight = Math.max(height * 3.6, 10)
  const offset = height * 1.7

  corners.forEach((corner, index) => {
    const dx = center.x - corner.x
    const dz = center.z - corner.z
    const length = Math.hypot(dx, dz) || 1
    const ux = dx / length
    const uz = dz / length

    // Arc the camera over the corner by swinging the offset direction, rather
    // than dollying along it — the corner then reveals itself in parallax.
    const swing = 0.5 // radians either side of the inward direction
    const rotate = (angle: number): readonly [number, number] => [
      ux * Math.cos(angle) - uz * Math.sin(angle),
      ux * Math.sin(angle) + uz * Math.cos(angle),
    ]
    const [ax, az] = rotate(-swing)
    const [bx, bz] = rotate(swing)

    // Aim just inside the corner: the corner point is the wall centreline, so
    // looking straight at it fills the frame with the top face of the wall.
    const gaze = Math.min(1.6, length * 0.25)
    const focus: Vector3Tuple = [corner.x + ux * gaze, height * 0.2, corner.z + uz * gaze]

    shots.push({
      id: `corner-${index}`,
      label: `Corner ${index + 1} of ${corners.length}`,
      from: [corner.x + ax * offset, camHeight, corner.z + az * offset],
      to: [corner.x + bx * offset, camHeight * 0.88, corner.z + bz * offset],
      lookFrom: focus,
      lookTo: focus,
      seconds: 4.5,
    })
  })

  // 3b. One eye-level shot from the middle of the plan, which is reliably open
  // floor, so the tour includes a sense of human scale.
  shots.push({
    id: 'guest-view',
    label: 'Guest view',
    from: [center.x, EYE_HEIGHT, center.z + reach * 0.22],
    to: [center.x, EYE_HEIGHT, center.z - reach * 0.12],
    lookFrom: [center.x, EYE_HEIGHT * 0.9, center.z - reach * 0.4],
    lookTo: [center.x, EYE_HEIGHT * 0.9, center.z - reach * 0.5],
    seconds: 5.5,
  })

  // 4. Close on a slow pull-back, so a looping tour rejoins its own opening.
  shots.push({
    id: 'finale',
    label: 'Full room',
    from: [center.x, EYE_HEIGHT, center.z + reach * 0.15],
    to: [center.x - arcRadius * 0.8, arcHeight, center.z + arcRadius * 0.7],
    lookFrom: [center.x, EYE_HEIGHT, center.z - reach * 0.2],
    lookTo: [center.x, height * 0.3, center.z],
    seconds: 7,
  })

  return shots
}

/** Total tour length in seconds, for the UI. */
export function tourDuration(shots: readonly TourShot[]): number {
  return shots.reduce((total, shot) => total + shot.seconds, 0)
}
