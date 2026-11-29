import { describe, expect, it } from 'vitest'
import type { WallPath } from '../../types'
import type { PlanBounds } from '../wallGeometry'
import { buildPlanGeometry } from './geometry'

function bounds(halfWidth: number, halfDepth: number, height = 2.8): PlanBounds {
  return {
    minX: -halfWidth, maxX: halfWidth, minZ: -halfDepth, maxZ: halfDepth,
    width: halfWidth * 2, depth: halfDepth * 2, height, centerX: 0, centerZ: 0,
  }
}
const wall = (id: string, points: { x: number; y: number }[]): WallPath => ({ id, points, height: 2.8, closed: false })

/**
 * A 20 x 10 m shell split into four by a cross of walls.
 *
 * Every gap is drawn where no other wall crosses it: the way in at x = -5 in
 * the south wall, a doorway between the south pair at y = -2.5, and one from
 * each south room up to the room above it. The north pair share no door, so the
 * route between them has to go the long way round.
 */
const FOUR_ROOMS: WallPath[] = [
  wall('south-a', [{ x: -10, y: -5 }, { x: -5.45, y: -5 }]),
  wall('south-b', [{ x: -4.55, y: -5 }, { x: 10, y: -5 }]),
  wall('shell', [{ x: 10, y: -5 }, { x: 10, y: 5 }, { x: -10, y: 5 }, { x: -10, y: -5 }]),
  wall('cross-v-a', [{ x: 0, y: -5 }, { x: 0, y: -2.95 }]),
  wall('cross-v-b', [{ x: 0, y: -2.05 }, { x: 0, y: 5 }]),
  wall('cross-h-a', [{ x: -10, y: 0 }, { x: -5.45, y: 0 }]),
  wall('cross-h-b', [{ x: -4.55, y: 0 }, { x: 4.55, y: 0 }]),
  wall('cross-h-c', [{ x: 5.45, y: 0 }, { x: 10, y: 0 }]),
]
const FOUR = bounds(10, 5)

describe('buildPlanGeometry', () => {
  it('finds a room per enclosed space, centred on its most open part', () => {
    const plan = buildPlanGeometry(FOUR_ROOMS, FOUR)
    expect(plan.rooms).toHaveLength(4)
    // One per quadrant, near its middle — "most open part", not an arithmetic centre.
    for (const [x, y] of [[-5, -2.5], [-5, 2.5], [5, -2.5], [5, 2.5]]) {
      const near = plan.rooms.find((r) => Math.hypot(r.centre.x - x, r.centre.y - y) < 1)
      expect(near, `no room near (${x}, ${y})`).toBeDefined()
    }
    for (const room of plan.rooms) expect(room.area).toBeGreaterThan(40)
  })

  it('finds a doorway wherever two rooms meet', () => {
    const plan = buildPlanGeometry(FOUR_ROOMS, FOUR)
    const inner = plan.openings.filter((o) => !o.exterior)
    // Three: the two north rooms are deliberately not joined to each other.
    expect(inner).toHaveLength(3)
    for (const opening of inner) {
      expect(opening.rooms).toHaveLength(2)
      expect(opening.width).toBeGreaterThan(0.5)
    }
  })

  it('tells a way in from a way through', () => {
    const plan = buildPlanGeometry(FOUR_ROOMS, FOUR)
    const exterior = plan.openings.filter((o) => o.exterior)
    expect(exterior.length).toBeGreaterThanOrEqual(1)
    for (const opening of exterior) expect(opening.rooms).toHaveLength(1)

    // The widest, rather than the only one. Indoors is decided on a coarser
    // lattice than the grid, so the boundary can graze the inside face of a
    // wall and leave a narrow phantom seam. Those are always slimmer than a
    // real doorway, and the widest way out is the door that was drawn.
    const widest = [...exterior].sort((a, b) => b.width - a.width)[0]
    expect(widest?.at.x).toBeCloseTo(-5, 0)
    expect(widest?.at.y).toBeCloseTo(-5, 0)
    for (const opening of exterior) {
      if (opening !== widest) expect(opening.width).toBeLessThan(widest?.width ?? 0)
    }
  })

  it('knows inside from outside from solid', () => {
    const plan = buildPlanGeometry(FOUR_ROOMS, FOUR)
    expect(plan.roomAt({ x: -5, y: -2.5 })).toBe(plan.rooms.find((r) => r.centre.x < 0 && r.centre.y < 0)?.id)
    expect(plan.isOutside({ x: 0, y: -40 })).toBe(true)
    expect(plan.roomAt({ x: 0, y: -40 })).toBeNull()
    // Inside the wall itself is neither a room nor outdoors.
    expect(plan.roomAt({ x: -10, y: 0 })).toBeNull()
    expect(plan.isOutside({ x: -10, y: 0 })).toBe(false)
  })

  it('measures the elbow room a camera has', () => {
    const plan = buildPlanGeometry(FOUR_ROOMS, FOUR)
    expect(plan.clearanceAt({ x: -5, y: -2.5 })).toBeGreaterThan(1.5)
    // Standing in a doorway there is barely any.
    expect(plan.clearanceAt({ x: -5, y: 0 })).toBeLessThan(0.6)
  })

  it('answers plainly for plans with nothing to walk in', () => {
    expect(buildPlanGeometry([], FOUR).rooms).toEqual([])
    expect(buildPlanGeometry(FOUR_ROOMS, null).rooms).toEqual([])
    // A line encloses nothing, so there is no room and nothing is inside.
    const stick = buildPlanGeometry([wall('stick', [{ x: -4, y: 0 }, { x: 4, y: 0 }])], FOUR)
    expect(stick.rooms).toEqual([])
    expect(stick.openings).toEqual([])
  })

  it('leaves out a cupboard nobody could stand in', () => {
    const plan = buildPlanGeometry(
      [...FOUR_ROOMS, wall('cup-a', [{ x: 8, y: 5 }, { x: 8, y: 3.6 }]), wall('cup-b', [{ x: 8, y: 3.6 }, { x: 10, y: 3.6 }])],
      FOUR,
    )
    for (const room of plan.rooms) expect(room.area).toBeGreaterThanOrEqual(3)
  })

  it('reads one undivided hall as one room with one way in', () => {
    const hall = [
      wall('a', [{ x: -6, y: -4 }, { x: -0.45, y: -4 }]),
      wall('b', [{ x: 0.45, y: -4 }, { x: 6, y: -4 }]),
      wall('c', [{ x: 6, y: -4 }, { x: 6, y: 4 }, { x: -6, y: 4 }, { x: -6, y: -4 }]),
    ]
    const plan = buildPlanGeometry(hall, bounds(6, 4))
    expect(plan.rooms).toHaveLength(1)
    expect(plan.openings.filter((o) => !o.exterior)).toHaveLength(0)
    expect(plan.openings.filter((o) => o.exterior)).toHaveLength(1)
  })
})
