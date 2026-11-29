import { describe, expect, it } from 'vitest'
import type { WallPath } from '@venue/shared'
import { clampHeight, midpointOf, movePoint, planOf, rayToGround, translatePoints, worldOf } from './drag3d'

describe('plan and world', () => {
  it('round-trips through the y flip', () => {
    const plan = { x: 3, y: -4 }
    expect(planOf(worldOf(plan))).toEqual(plan)
    expect(worldOf({ x: 3, y: 4 })).toEqual([3, 0, -4])
  })
})

describe('a pointer ray meeting the floor', () => {
  it('finds the point under a ray aimed down', () => {
    // From 10 m up, pointing down and forward at 45°.
    const at = rayToGround([0, 10, 0], [0, -1, -1])
    expect(at).toEqual({ x: 0, y: 10 })
  })

  it('answers nothing for a ray aimed at the sky', () => {
    expect(rayToGround([0, 2, 0], [0, 1, 0])).toBeNull()
  })

  it('answers nothing for a ray running along the floor', () => {
    expect(rayToGround([0, 2, 0], [1, 0, 0])).toBeNull()
  })

  it('takes the ground height it is given, for a raised floor', () => {
    expect(rayToGround([0, 10, 0], [0, -1, 0], 4)).toEqual({ x: 0, y: -0 })
  })
})

describe('moving a wall', () => {
  const points = [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 3 }]

  it('moves one end and leaves the rest alone', () => {
    const next = movePoint(points, 2, { x: 9, y: 9 })
    expect(next).toEqual([{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 9, y: 9 }])
    // A copy, never the same objects: the store keeps the old array for undo.
    expect(next[0]).not.toBe(points[0])
  })

  it('translates every point by the same amount', () => {
    expect(translatePoints(points, 1, -2)).toEqual([{ x: 1, y: -2 }, { x: 5, y: -2 }, { x: 5, y: 1 }])
  })

  it('puts the body handle at the middle of the run', () => {
    const path: WallPath = { id: 'a', points, height: 2.8, closed: false }
    const mid = midpointOf(path)
    expect(mid.x).toBeCloseTo(8 / 3, 9)
    expect(mid.y).toBeCloseTo(1, 9)
  })
})

describe('wall height', () => {
  it('keeps a height the room can have', () => {
    expect(clampHeight(2.8)).toBe(2.8)
    expect(clampHeight(0)).toBe(0.3)
    expect(clampHeight(-5)).toBe(0.3)
    expect(clampHeight(500)).toBe(12)
  })

  it('refuses a height that is not a number', () => {
    expect(clampHeight(Number.NaN)).toBe(0.3)
    expect(clampHeight(Number.POSITIVE_INFINITY)).toBe(12)
  })
})
