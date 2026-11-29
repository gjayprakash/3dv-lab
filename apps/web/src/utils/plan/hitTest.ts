import type { Point2D, WallPath } from '../../types'

/**
 * What the user clicked on.
 *
 * Endpoints beat bodies: a click near the corner of a wall means the corner,
 * because dragging a corner is the finer operation and the one you would have
 * to zoom in to hit otherwise. Nearer beats further among equals.
 */

export interface WallHit {
  readonly pathId: string
  /** Which point, when an end of the run was hit. */
  readonly pointIndex: number | null
  /** Which segment, when the body was hit. */
  readonly segmentIndex: number | null
  /** Plan distance from the cursor to what was hit. */
  readonly distance: number
}

export interface OpeningHit {
  readonly pathId: string
  readonly index: number
  readonly at: Point2D
  readonly distance: number
}

function projectOnto(point: Point2D, from: Point2D, to: Point2D): Point2D {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const lengthSquared = dx * dx + dy * dy
  if (lengthSquared <= 1e-12) return from
  const t = Math.max(0, Math.min(1, ((point.x - from.x) * dx + (point.y - from.y) * dy) / lengthSquared))
  return { x: from.x + dx * t, y: from.y + dy * t }
}

/** The wall under the cursor, within `radius` metres, or null. */
export function hitTest(paths: readonly WallPath[], at: Point2D, radius: number): WallHit | null {
  let corner: WallHit | null = null
  let body: WallHit | null = null

  for (const path of paths) {
    const { points } = path
    for (const [index, point] of points.entries()) {
      const away = Math.hypot(point.x - at.x, point.y - at.y)
      if (away <= radius && (!corner || away < corner.distance)) {
        corner = { pathId: path.id, pointIndex: index, segmentIndex: null, distance: away }
      }
    }

    const limit = path.closed ? points.length : points.length - 1
    for (let index = 0; index < limit; index++) {
      const from = points[index]
      const to = points[(index + 1) % points.length]
      if (!from || !to) continue
      const foot = projectOnto(at, from, to)
      const away = Math.hypot(foot.x - at.x, foot.y - at.y)
      if (away <= radius && (!body || away < body.distance)) {
        body = { pathId: path.id, pointIndex: null, segmentIndex: index, distance: away }
      }
    }
  }

  return corner ?? body
}

/** Where along a path an opening sits, in metres from its start. */
function lengthsOf(path: WallPath): { total: number; segments: number[] } {
  const limit = path.closed ? path.points.length : path.points.length - 1
  const segments: number[] = []
  let total = 0
  for (let index = 0; index < limit; index++) {
    const from = path.points[index]
    const to = path.points[(index + 1) % path.points.length]
    const length = from && to ? Math.hypot(to.x - from.x, to.y - from.y) : 0
    segments.push(length)
    total += length
  }
  return { total, segments }
}

/** The plan point at a fraction along a path, for drawing and for hit-testing. */
export function pointAlong(path: WallPath, t: number): Point2D | null {
  const { total, segments } = lengthsOf(path)
  if (total <= 0) return null
  let target = t * total
  for (const [index, length] of segments.entries()) {
    if (target <= length || index === segments.length - 1) {
      const from = path.points[index]
      const to = path.points[(index + 1) % path.points.length]
      if (!from || !to || length <= 0) return from ?? null
      const k = Math.max(0, Math.min(1, target / length))
      return { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k }
    }
    target -= length
  }
  return null
}

/** The fraction along a path nearest a plan point — where a new opening goes. */
export function fractionAlong(path: WallPath, at: Point2D): number {
  const { total, segments } = lengthsOf(path)
  if (total <= 0) return 0
  let walked = 0
  let best = { t: 0, distance: Infinity }
  for (const [index, length] of segments.entries()) {
    const from = path.points[index]
    const to = path.points[(index + 1) % path.points.length]
    if (from && to && length > 0) {
      const foot = projectOnto(at, from, to)
      const away = Math.hypot(foot.x - at.x, foot.y - at.y)
      if (away < best.distance) {
        const into = Math.hypot(foot.x - from.x, foot.y - from.y)
        best = { t: (walked + into) / total, distance: away }
      }
    }
    walked += length
  }
  return best.t
}

/** The opening under the cursor, for the erase tool. */
export function openingAt(paths: readonly WallPath[], at: Point2D, radius: number): OpeningHit | null {
  let best: OpeningHit | null = null
  for (const path of paths) {
    for (const [index, opening] of (path.openings ?? []).entries()) {
      // An opening runs from `t` for its width, so the middle is half a width on.
      const { total } = lengthsOf(path)
      if (total <= 0) continue
      const centre = pointAlong(path, Math.min(1, opening.t + opening.width / 2 / total))
      if (!centre) continue
      const away = Math.hypot(centre.x - at.x, centre.y - at.y)
      if (away <= radius && (!best || away < best.distance)) {
        best = { pathId: path.id, index, at: centre, distance: away }
      }
    }
  }
  return best
}
