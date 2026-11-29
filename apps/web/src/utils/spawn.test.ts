import { describe, expect, it } from 'vitest'
import type { WallPath } from '../types'
import type { PlanBounds } from './wallGeometry'
import { findSpawn } from './spawn'

/**
 * A 16 x 8 m hall whose bottom wall is cut for a 1.8 m entrance centred at
 * x = 0. The wall runs clockwise from the top-left, so the piece before the
 * gap ends at (-0.9, -4) and carries the opening at t = 1.
 */
const HALL: WallPath[] = [
  {
    id: 'run',
    height: 2.8,
    closed: false,
    points: [
      { x: 0.9, y: -4 },
      { x: 8, y: -4 },
      { x: 8, y: 4 },
      { x: -8, y: 4 },
      { x: -8, y: -4 },
      { x: -0.9, y: -4 },
    ],
    openings: [{ kind: 'entrance', label: 'MAIN ENTRANCE', t: 1, width: 1.8 }],
  },
]
const BOUNDS: PlanBounds = { minX: -8, maxX: 8, minZ: -4, maxZ: 4, width: 16, depth: 8, height: 2.8, centerX: 0, centerZ: 0 }

describe('findSpawn', () => {
  it('starts a step inside the entrance, facing into the room', () => {
    const spawn = findSpawn(HALL, BOUNDS)
    // 0.8 m in from the gap's centre at (0, -4): inside, not in the doorway.
    expect(spawn.position[0]).toBeCloseTo(0, 5)
    expect(-spawn.position[2]).toBeCloseTo(-4 + 0.8, 5)
    // Facing +y in plan space, which is yaw 0 for the camera.
    expect(spawn.yaw).toBeCloseTo(0, 5)
  })

  it('takes the most open point when no entrance is recorded', () => {
    const plain = HALL.map((path) => ({ id: path.id, height: path.height, closed: path.closed, points: path.points }))
    const spawn = findSpawn(plain, BOUNDS)
    // Somewhere in the middle of the hall, well away from the walls.
    expect(Math.abs(spawn.position[0])).toBeLessThan(4)
    expect(Math.abs(spawn.position[2])).toBeLessThan(2)
    expect(-spawn.position[2]).not.toBeCloseTo(-3.2, 1)
  })

  it('works from the start of a wall too', () => {
    const reversed: WallPath[] = [
      {
        id: 'run',
        height: 2.8,
        closed: false,
        points: [...HALL[0]!.points].reverse(),
        openings: [{ kind: 'entrance', t: 0, width: 1.8 }],
      },
    ]
    const spawn = findSpawn(reversed, BOUNDS)
    expect(spawn.position[0]).toBeCloseTo(0, 5)
    expect(-spawn.position[2]).toBeCloseTo(-3.2, 5)
  })
})
