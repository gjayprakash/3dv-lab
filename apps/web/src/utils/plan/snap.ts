import type { Point2D, WallPath } from '../../types'

/**
 * Where the cursor really means, given what is already drawn.
 *
 * Snapping is the difference between a plan editor and a drawing toy: walls
 * that nearly meet are a plan that nearly works, and every downstream thing —
 * the room graph, the doorways, the decoration — reads "nearly" as "not".
 *
 * The tolerance is in screen pixels rather than metres so it behaves the same
 * whether the user is looking at a whole venue or at one doorway. At 10 px/m a
 * 12 px radius is more than a metre; at 200 px/m it is six centimetres, and in
 * both cases it is "about a finger's width", which is what the hand expects.
 */

export type SnapKind = 'endpoint' | 'on-wall' | 'perpendicular' | 'angle' | 'grid' | 'free'

export interface SnapResult {
  readonly point: Point2D
  readonly kind: SnapKind
  /** The wall the snap locked to, for drawing the indicator. */
  readonly onWall?: { readonly from: Point2D; readonly to: Point2D }
}

export interface SnapOptions {
  readonly paths: readonly WallPath[]
  /** Screen pixels per metre, so the radius can be a screen distance. */
  readonly scale: number
  /** How near, in screen pixels. */
  readonly radiusPx?: number
  readonly grid: number
  /** Where the run being drawn started, when one is in progress. */
  readonly anchor?: Point2D | null
  /** False while Alt is held: the cursor means exactly where it is. */
  readonly enabled?: boolean
  /** Ignore these paths — the one being dragged must not snap to itself. */
  readonly exclude?: ReadonlySet<string>
}

const DEFAULT_RADIUS_PX = 12
/** Directions the angle lock offers. */
const ANGLE_STEP = Math.PI / 12
/** Within this of a right angle, lock hard: square is what buildings are. */
const SQUARE_TOLERANCE = (5 * Math.PI) / 180

function distance(a: Point2D, b: Point2D): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

/** Every segment of every path, as the snapper sees them. */
function segments(paths: readonly WallPath[], exclude?: ReadonlySet<string>): { from: Point2D; to: Point2D }[] {
  const out: { from: Point2D; to: Point2D }[] = []
  for (const path of paths) {
    if (exclude?.has(path.id)) continue
    const limit = path.closed ? path.points.length : path.points.length - 1
    for (let index = 0; index < limit; index++) {
      const from = path.points[index]
      const to = path.points[(index + 1) % path.points.length]
      if (from && to) out.push({ from, to })
    }
  }
  return out
}

/** The nearest point on a segment, and how far along it that is. */
function projectOnto(point: Point2D, from: Point2D, to: Point2D): { at: Point2D; t: number } {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const lengthSquared = dx * dx + dy * dy
  if (lengthSquared <= 1e-12) return { at: from, t: 0 }
  const t = Math.max(0, Math.min(1, ((point.x - from.x) * dx + (point.y - from.y) * dy) / lengthSquared))
  return { at: { x: from.x + dx * t, y: from.y + dy * t }, t }
}

/** Rounds a direction to 15°, and hard to a right angle when it is nearly one. */
export function lockAngle(from: Point2D, to: Point2D): Point2D {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const length = Math.hypot(dx, dy)
  if (length <= 1e-9) return to
  const angle = Math.atan2(dy, dx)

  const square = Math.round(angle / (Math.PI / 2)) * (Math.PI / 2)
  const locked =
    Math.abs(angle - square) <= SQUARE_TOLERANCE ? square : Math.round(angle / ANGLE_STEP) * ANGLE_STEP
  return { x: from.x + Math.cos(locked) * length, y: from.y + Math.sin(locked) * length }
}

/**
 * Resolves the cursor to the point the user means.
 *
 * In order, strongest first: the end of an existing wall, because that is how
 * walls join; a point along one, for a T-junction or a doorway; the
 * perpendicular dropped from the run being drawn, which is how a partition
 * meets a wall squarely; then the angle lock; then the grid. Only the first
 * one that answers is used — a weaker snap must never pull a point off a
 * stronger one.
 */
export function snap(cursor: Point2D, options: SnapOptions): SnapResult {
  const { paths, scale, grid, anchor = null, enabled = true, exclude } = options
  if (!enabled) return { point: cursor, kind: 'free' }

  const radius = (options.radiusPx ?? DEFAULT_RADIUS_PX) / Math.max(scale, 1e-6)
  const walls = segments(paths, exclude)

  // 1. The end of a wall.
  let best: { point: Point2D; distance: number } | null = null
  for (const wall of walls) {
    for (const end of [wall.from, wall.to]) {
      const away = distance(cursor, end)
      if (away <= radius && (!best || away < best.distance)) best = { point: end, distance: away }
    }
  }
  if (best) return { point: best.point, kind: 'endpoint' }

  // 2. A point along a wall.
  let onWall: { point: Point2D; distance: number; wall: { from: Point2D; to: Point2D } } | null = null
  for (const wall of walls) {
    const { at } = projectOnto(cursor, wall.from, wall.to)
    const away = distance(cursor, at)
    if (away <= radius && (!onWall || away < onWall.distance)) onWall = { point: at, distance: away, wall }
  }
  if (onWall) return { point: onWall.point, kind: 'on-wall', onWall: onWall.wall }

  // 3. Square to a wall the run starts on, which is how a partition meets one.
  if (anchor) {
    for (const wall of walls) {
      const ux = wall.to.x - wall.from.x
      const uy = wall.to.y - wall.from.y
      const length = Math.hypot(ux, uy)
      if (length <= 1e-9) continue
      // Does the anchor sit on this wall? Only then is "perpendicular to it"
      // a line the user is drawing along.
      const { at } = projectOnto(anchor, wall.from, wall.to)
      if (distance(anchor, at) > radius) continue
      const nx = -uy / length
      const ny = ux / length
      const reach = (cursor.x - anchor.x) * nx + (cursor.y - anchor.y) * ny
      const foot = { x: anchor.x + nx * reach, y: anchor.y + ny * reach }
      if (distance(cursor, foot) <= radius) return { point: foot, kind: 'perpendicular', onWall: wall }
    }

    // 4. The angle lock, which always answers when a run is in progress.
    const locked = lockAngle(anchor, cursor)
    if (distance(cursor, locked) <= radius) return { point: locked, kind: 'angle' }
  }

  // 5. The grid.
  const gridded = { x: Math.round(cursor.x / grid) * grid, y: Math.round(cursor.y / grid) * grid }
  if (distance(cursor, gridded) <= radius) return { point: gridded, kind: 'grid' }

  return { point: cursor, kind: 'free' }
}
