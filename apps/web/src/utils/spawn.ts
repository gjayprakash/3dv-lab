import type { BriefWall } from '@venue/shared'
import type { Vector3Tuple, WallPath } from '../types'
import type { PlanBounds } from './wallGeometry'

/**
 * Where to put the player when Walk mode starts, and which way to face.
 *
 * The obvious answer — the centre of the plan's bounding box — is wrong more
 * often than not. On any real hall it lands inside a partition, in a store
 * cupboard, or a hand's breadth from a wall, and the first thing the user sees
 * is a wall face filling the frame. Rapier then has to shove a capsule out of a
 * collider it was born inside, which does not look like walking.
 *
 * So the spawn is the most open spot in the plan: the sampled point with the
 * greatest distance to any wall, restricted to points that are enclosed by
 * walls so an exterior corner of the bounding box cannot win. The facing is the
 * direction with the longest clear line of sight from there. Both are a few
 * hundred thousand point-segment tests on a coarse grid — well under a
 * millisecond, and only run when the plan changes.
 */

export interface Spawn {
  /** World space; y is the player's feet. */
  readonly position: Vector3Tuple
  /** Rotation about Y that faces the longest open line of sight. */
  readonly yaw: number
}

/** One wall run's straight piece, in plan space. */
export interface Segment {
  readonly ax: number
  readonly ay: number
  readonly bx: number
  readonly by: number
}

/** Samples per axis across the plan. */
const GRID = 28
/** Keep candidates off the very edge of the bounds. */
const INSET = 0.3
/** Directions tried when choosing which way to face. */
const HEADINGS = 32
/** Rays a candidate must be boxed in on to count as indoors. */
const ENCLOSED_RAYS = 3
/** Feet start slightly above the floor and settle under gravity. */
const FEET_Y = 0.6
/** How far inside the entrance a walk begins: through the door, not in it. */
const ENTRANCE_INSET = 0.8

export function segmentsOf(paths: readonly WallPath[]): Segment[] {
  const out: Segment[] = []
  for (const path of paths) {
    const count = path.points.length
    const limit = path.closed ? count : count - 1
    for (let index = 0; index < limit; index++) {
      const a = path.points[index]
      const b = path.points[(index + 1) % count]
      if (a && b) out.push({ ax: a.x, ay: a.y, bx: b.x, by: b.y })
    }
  }
  return out
}

/**
 * The same segments, as the `BriefWall`s every consumer downstream wants.
 *
 * Ids are positional because nothing downstream looks them up — they exist so
 * a wall can be named in a log line, not so it can be found again.
 */
export function wallsOf(paths: readonly WallPath[]): BriefWall[] {
  return segmentsOf(paths).map((segment, index) => ({ id: `seg-${index}`, ...segment }))
}

export function distanceToSegment(px: number, py: number, s: Segment): number {
  const dx = s.bx - s.ax
  const dy = s.by - s.ay
  const lengthSq = dx * dx + dy * dy
  const t =
    lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((px - s.ax) * dx + (py - s.ay) * dy) / lengthSq))
  return Math.hypot(px - (s.ax + t * dx), py - (s.ay + t * dy))
}

/** Distance along the ray from (px, py) in direction (dx, dy) to the segment, or null. */
function rayToSegment(px: number, py: number, dx: number, dy: number, s: Segment): number | null {
  const ex = s.bx - s.ax
  const ey = s.by - s.ay
  const denominator = dx * ey - dy * ex
  if (Math.abs(denominator) < 1e-9) return null
  const wx = s.ax - px
  const wy = s.ay - py
  const t = (wx * ey - wy * ex) / denominator
  const u = (wx * dy - wy * dx) / denominator
  return t >= 0 && u >= 0 && u <= 1 ? t : null
}

export function nearestHit(
  px: number,
  py: number,
  dx: number,
  dy: number,
  segments: readonly Segment[],
): number {
  let nearest = Infinity
  for (const segment of segments) {
    const hit = rayToSegment(px, py, dx, dy, segment)
    if (hit !== null && hit < nearest) nearest = hit
  }
  return nearest
}

/** How many of the four axis rays run into a wall — four means boxed in. */
export function enclosure(px: number, py: number, segments: readonly Segment[]): number {
  let count = 0
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
    if (nearestHit(px, py, dx, dy, segments) < Infinity) count++
  }
  return count
}

/** Plan direction to camera yaw: the camera looks down -Z at yaw 0, and plan y is world -z. */
function yawToward(dx: number, dy: number): number {
  return Math.atan2(-dx, dy)
}

/**
 * Just inside the entrance, facing in, when the plan knows where that is.
 *
 * A cleaned plan records its doorways on the walls; an `entrance` among them
 * is where a guest arrives, and that is a better first frame than the most
 * open point. The opening sits at one end of its wall: the gap runs on from
 * the end (`t = 1`) or back from the start (`t = 0`), so its centre is half a
 * width past that end along the wall. Of the two points a step inside either
 * side of the gap, the enclosed one is the room. Null when there is no
 * entrance, or neither side is indoors.
 */
function entranceSpawn(wallPaths: readonly WallPath[], segments: readonly Segment[]): Spawn | null {
  for (const path of wallPaths) {
    const entrance = path.openings?.find((opening) => opening.kind === 'entrance')
    if (!entrance || path.points.length < 2) continue
    const atEnd = entrance.t >= 0.5
    const tip = atEnd ? path.points[path.points.length - 1] : path.points[0]
    const before = atEnd ? path.points[path.points.length - 2] : path.points[1]
    if (!tip || !before) continue
    const length = Math.hypot(tip.x - before.x, tip.y - before.y)
    if (length === 0) continue
    // Along the wall, pointing out of the wall's end into the gap.
    const dx = (tip.x - before.x) / length
    const dy = (tip.y - before.y) / length
    const centreX = tip.x + dx * (entrance.width / 2)
    const centreY = tip.y + dy * (entrance.width / 2)

    let best: { x: number; y: number; nx: number; ny: number; enclosed: number } | null = null
    for (const side of [1, -1] as const) {
      const nx = -dy * side
      const ny = dx * side
      const x = centreX + nx * ENTRANCE_INSET
      const y = centreY + ny * ENTRANCE_INSET
      const enclosed = enclosure(x, y, segments)
      if (!best || enclosed > best.enclosed) best = { x, y, nx, ny, enclosed }
    }
    if (best && best.enclosed >= ENCLOSED_RAYS) {
      return { position: [best.x, FEET_Y, -best.y], yaw: yawToward(best.nx, best.ny) }
    }
  }
  return null
}

export function findSpawn(wallPaths: readonly WallPath[], bounds: PlanBounds | null): Spawn {
  if (!bounds) return { position: [0, FEET_Y, 0], yaw: 0 }

  const segments = segmentsOf(wallPaths)
  const atEntrance = entranceSpawn(wallPaths, segments)
  if (atEntrance) return atEntrance
  // Bounds are in world space (z = -y); work in plan space throughout.
  const minX = bounds.minX + INSET
  const maxX = bounds.maxX - INSET
  const minY = -bounds.maxZ + INSET
  const maxY = -bounds.minZ - INSET

  const centerX = (minX + maxX) / 2
  const centerY = (minY + maxY) / 2
  if (segments.length === 0 || maxX <= minX || maxY <= minY) {
    return { position: [centerX, FEET_Y, -centerY], yaw: 0 }
  }

  let best = { x: centerX, y: centerY, clearance: -Infinity, enclosed: -1 }
  for (let i = 0; i < GRID; i++) {
    for (let j = 0; j < GRID; j++) {
      const x = minX + ((maxX - minX) * i) / (GRID - 1)
      const y = minY + ((maxY - minY) * j) / (GRID - 1)

      let clearance = Infinity
      for (const segment of segments) {
        const distance = distanceToSegment(x, y, segment)
        if (distance < clearance) clearance = distance
      }
      // Anything less open than the best so far cannot win, whatever its
      // enclosure, so the four ray casts are skipped for it.
      if (clearance <= best.clearance && best.enclosed >= ENCLOSED_RAYS) continue

      const enclosed = enclosure(x, y, segments)
      const indoors = enclosed >= ENCLOSED_RAYS
      const bestIndoors = best.enclosed >= ENCLOSED_RAYS
      // Indoors beats outdoors; otherwise the more open point wins.
      if ((indoors && !bestIndoors) || (indoors === bestIndoors && clearance > best.clearance)) {
        best = { x, y, clearance, enclosed }
      }
    }
  }

  // Face the longest clear line of sight, so the first frame is the room, not
  // the nearest wall.
  let yaw = 0
  let farthest = -1
  for (let k = 0; k < HEADINGS; k++) {
    const angle = (k / HEADINGS) * Math.PI * 2
    const dx = Math.cos(angle)
    const dy = Math.sin(angle)
    const distance = nearestHit(best.x, best.y, dx, dy, segments)
    if (distance > farthest) {
      farthest = distance
      yaw = yawToward(dx, dy)
    }
  }

  return { position: [best.x, FEET_Y, -best.y], yaw }
}
