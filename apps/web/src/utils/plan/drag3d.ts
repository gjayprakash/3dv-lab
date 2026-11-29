import type { Point2D, WallPath } from '../../types'

/**
 * The arithmetic behind dragging a wall in the room.
 *
 * Pure, and in plan space, so the snapping resolver written for the 2D canvas
 * applies unchanged — the two views are the same editor seen from different
 * angles, and they must not drift into two sets of rules.
 */

/** Plan `(x, y)` is world `(x, 0, -y)`; this is that, both ways. */
export function planOf(world: readonly [number, number, number]): Point2D {
  return { x: world[0], y: -world[2] }
}

export function worldOf(plan: Point2D, y = 0): [number, number, number] {
  return [plan.x, y, -plan.y]
}

/**
 * Where a ray through the scene meets the floor.
 *
 * Null when it points at the sky or runs parallel to the ground: a drag has to
 * land somewhere real, and a handle followed to the horizon is worse than a
 * handle that stops.
 */
export function rayToGround(
  origin: readonly [number, number, number],
  direction: readonly [number, number, number],
  groundY = 0,
): Point2D | null {
  const dy = direction[1]
  if (Math.abs(dy) < 1e-6) return null
  const distance = (groundY - origin[1]) / dy
  if (distance <= 0) return null
  return planOf([origin[0] + direction[0] * distance, 0, origin[2] + direction[2] * distance])
}

/** A wall's points with one of them moved. */
export function movePoint(points: readonly Point2D[], index: number, to: Point2D): Point2D[] {
  return points.map((point, at) => (at === index ? { ...to } : { ...point }))
}

/** A wall's points all shifted by the same amount. */
export function translatePoints(points: readonly Point2D[], dx: number, dy: number): Point2D[] {
  return points.map((point) => ({ x: point.x + dx, y: point.y + dy }))
}

/** Shortest and tallest a wall may be dragged to, in metres. */
export const MIN_WALL_HEIGHT = 0.3
export const MAX_WALL_HEIGHT = 12

/**
 * A height the room can actually have.
 *
 * A wall dragged to nothing leaves a plan that renders as an empty field, and
 * one dragged to the stratosphere breaks every camera the tour has. Neither is
 * ever what the handle was for.
 */
export function clampHeight(metres: number): number {
  // Only NaN falls back; an infinity is a handle dragged a very long way, and
  // the answer to that is the tallest wall allowed, not the shortest.
  if (Number.isNaN(metres)) return MIN_WALL_HEIGHT
  return Math.min(MAX_WALL_HEIGHT, Math.max(MIN_WALL_HEIGHT, metres))
}

/** The middle of a wall run, where the body handle sits. */
export function midpointOf(path: WallPath): Point2D {
  let x = 0
  let y = 0
  for (const point of path.points) {
    x += point.x
    y += point.y
  }
  const count = Math.max(1, path.points.length)
  return { x: x / count, y: y / count }
}
