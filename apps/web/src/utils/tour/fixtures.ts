import type { WallPath } from '../../types'
import type { PlanBounds } from '../wallGeometry'

/** Shared plans for the tour tests, so a change of shape shows up in every one of them. */

export const wall = (id: string, points: { x: number; y: number }[]): WallPath => ({
  id, points, height: 2.8, closed: false,
})

export function planBoundsOf(halfWidth: number, halfDepth: number, height = 2.8): PlanBounds {
  return {
    minX: -halfWidth, maxX: halfWidth, minZ: -halfDepth, maxZ: halfDepth,
    width: halfWidth * 2, depth: halfDepth * 2, height, centerX: 0, centerZ: 0,
  }
}

/**
 * A 20 x 10 m shell split into four by a cross of walls.
 *
 * The way in is at x = -5 in the south wall. The south pair share a door, and
 * each south room has one up to the room above it — but the north pair do not,
 * so getting between them means going back down and round.
 */
export const FOUR_ROOM_PLAN: WallPath[] = [
  wall('south-a', [{ x: -10, y: -5 }, { x: -5.45, y: -5 }]),
  wall('south-b', [{ x: -4.55, y: -5 }, { x: 10, y: -5 }]),
  wall('shell', [{ x: 10, y: -5 }, { x: 10, y: 5 }, { x: -10, y: 5 }, { x: -10, y: -5 }]),
  wall('cross-v-a', [{ x: 0, y: -5 }, { x: 0, y: -2.95 }]),
  wall('cross-v-b', [{ x: 0, y: -2.05 }, { x: 0, y: 5 }]),
  wall('cross-h-a', [{ x: -10, y: 0 }, { x: -5.45, y: 0 }]),
  wall('cross-h-b', [{ x: -4.55, y: 0 }, { x: 4.55, y: 0 }]),
  wall('cross-h-c', [{ x: 5.45, y: 0 }, { x: 10, y: 0 }]),
]
export const FOUR_ROOM_BOUNDS = planBoundsOf(10, 5)

/** One 12 x 8 m room with a door in the south wall. */
export const ONE_ROOM_PLAN: WallPath[] = [
  wall('a', [{ x: -6, y: -4 }, { x: -0.45, y: -4 }]),
  wall('b', [{ x: 0.45, y: -4 }, { x: 6, y: -4 }]),
  wall('c', [{ x: 6, y: -4 }, { x: 6, y: 4 }, { x: -6, y: 4 }, { x: -6, y: -4 }]),
]
export const ONE_ROOM_BOUNDS = planBoundsOf(6, 4)

/** Sealed: four walls and no way in at all. */
export const SEALED_PLAN: WallPath[] = [
  wall('shell', [{ x: -6, y: -4 }, { x: 6, y: -4 }, { x: 6, y: 4 }, { x: -6, y: 4 }, { x: -6, y: -4 }]),
]
