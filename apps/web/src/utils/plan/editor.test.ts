import { describe, expect, it } from 'vitest'
import type { WallPath } from '@venue/shared'
import { fitTo, gridSpacing, panBy, toPlan, toScreen, zoomAt } from './viewport'
import { lockAngle, snap } from './snap'
import { fractionAlong, hitTest, openingAt, pointAlong } from './hitTest'

/** An L: 10 m east along y = 0, then 6 m north. */
const PLAN: WallPath[] = [
  { id: 'a', points: [{ x: 0, y: 0 }, { x: 10, y: 0 }], height: 2.8, closed: false },
  { id: 'b', points: [{ x: 10, y: 0 }, { x: 10, y: 6 }], height: 2.8, closed: false },
]

const VIEW = { scale: 20, centre: { x: 5, y: 3 }, width: 800, height: 600 }

describe('viewport', () => {
  it('round-trips a point through screen space', () => {
    const point = { x: 3.25, y: -1.5 }
    const back = toPlan(VIEW, toScreen(VIEW, point))
    expect(back.x).toBeCloseTo(point.x, 9)
    expect(back.y).toBeCloseTo(point.y, 9)
  })

  it('puts plan y up and screen y down', () => {
    const low = toScreen(VIEW, { x: 5, y: 0 })
    const high = toScreen(VIEW, { x: 5, y: 4 })
    expect(high.y).toBeLessThan(low.y)
  })

  it('keeps what is under the cursor under the cursor while zooming', () => {
    const at = { x: 120, y: 480 }
    const before = toPlan(VIEW, at)
    const after = toPlan(zoomAt(VIEW, 2.5, at), at)
    expect(after.x).toBeCloseTo(before.x, 9)
    expect(after.y).toBeCloseTo(before.y, 9)
  })

  it('refuses to zoom past its bounds', () => {
    expect(zoomAt(VIEW, 1e6, { x: 0, y: 0 }).scale).toBeLessThanOrEqual(400)
    expect(zoomAt(VIEW, 1e-6, { x: 0, y: 0 }).scale).toBeGreaterThanOrEqual(2)
  })

  it('pans by a screen delta in the direction of the drag', () => {
    // Dragging right moves the plan right, so the centre moves left.
    expect(panBy(VIEW, 20, 0).centre.x).toBeCloseTo(4, 9)
    expect(panBy(VIEW, 0, 20).centre.y).toBeCloseTo(4, 9)
  })

  it('steps the grid down as the view comes in', () => {
    expect(gridSpacing(5)).toBe(5)
    expect(gridSpacing(20)).toBe(1)
    expect(gridSpacing(60)).toBe(0.5)
    expect(gridSpacing(400)).toBe(0.1)
  })

  it('fits the whole plan on screen', () => {
    const view = fitTo(PLAN, 800, 600)
    const a = toScreen(view, { x: 0, y: 0 })
    const b = toScreen(view, { x: 10, y: 6 })
    for (const point of [a, b]) {
      expect(point.x).toBeGreaterThanOrEqual(0)
      expect(point.x).toBeLessThanOrEqual(800)
      expect(point.y).toBeGreaterThanOrEqual(0)
      expect(point.y).toBeLessThanOrEqual(600)
    }
  })

  it('gives an empty plan a usable view rather than infinity', () => {
    expect(fitTo([], 800, 600).scale).toBeGreaterThan(0)
  })
})

describe('snapping', () => {
  const options = { paths: PLAN, scale: 20, grid: 1 }

  it('takes the end of a wall over anything else', () => {
    // Near the corner and also near the wall body and near a grid line.
    const result = snap({ x: 9.9, y: 0.12 }, options)
    expect(result.kind).toBe('endpoint')
    expect(result.point).toEqual({ x: 10, y: 0 })
  })

  it('falls to a point on the wall for a T-junction', () => {
    const result = snap({ x: 4.2, y: 0.15 }, options)
    expect(result.kind).toBe('on-wall')
    expect(result.point.y).toBeCloseTo(0, 9)
    expect(result.point.x).toBeCloseTo(4.2, 9)
  })

  it('squares a run that starts on a wall', () => {
    // Anchored on the south wall, heading roughly north.
    const result = snap({ x: 4.08, y: 3 }, { ...options, anchor: { x: 4, y: 0 } })
    expect(result.kind).toBe('perpendicular')
    expect(result.point.x).toBeCloseTo(4, 9)
  })

  it('locks to the grid when nothing else is near', () => {
    const result = snap({ x: 3.05, y: 4.03 }, options)
    expect(result.kind).toBe('grid')
    expect(result.point).toEqual({ x: 3, y: 4 })
  })

  it('leaves the cursor alone when nothing is in reach', () => {
    // Half a metre from any grid line at 20 px/m is 10 m of screen — miles.
    expect(snap({ x: 3.5, y: 4.5 }, options).kind).toBe('free')
  })

  it('measures its reach in screen pixels, not metres', () => {
    const far = { x: 3.4, y: 0 }
    // Zoomed out, 0.4 m is a few pixels and the wall catches it.
    expect(snap({ x: 3.4, y: 0.4 }, { ...options, scale: 8 }).kind).toBe('on-wall')
    // Zoomed in, the same 0.4 m is 80 px away and it does not.
    expect(snap({ x: far.x, y: 0.4 }, { ...options, scale: 200 }).kind).not.toBe('on-wall')
  })

  it('does nothing at all while Alt is held', () => {
    const cursor = { x: 9.99, y: 0.01 }
    expect(snap(cursor, { ...options, enabled: false })).toEqual({ point: cursor, kind: 'free' })
  })

  it('never snaps a wall being dragged to itself', () => {
    const result = snap({ x: 9.98, y: 0.02 }, { ...options, exclude: new Set(['a', 'b']) })
    expect(result.kind).not.toBe('endpoint')
  })
})

describe('angle locking', () => {
  const from = { x: 0, y: 0 }

  it('locks hard to square when nearly square', () => {
    const locked = lockAngle(from, { x: 10, y: 0.4 })
    expect(locked.y).toBeCloseTo(0, 9)
    expect(locked.x).toBeCloseTo(Math.hypot(10, 0.4), 9)
  })

  it('locks to fifteen degrees elsewhere', () => {
    // 21.8° is nearer 15 than 30.
    const angle = (point: { x: number; y: number }): number =>
      (Math.atan2(point.y - from.y, point.x - from.x) * 180) / Math.PI
    expect(angle(lockAngle(from, { x: 10, y: 4 }))).toBeCloseTo(15, 6)
    expect(angle(lockAngle(from, { x: 10, y: 7 }))).toBeCloseTo(30, 6)
    expect(angle(lockAngle(from, { x: 4, y: 10 }))).toBeCloseTo(75, 6)
  })

  it('keeps the length the cursor asked for', () => {
    const locked = lockAngle(from, { x: 3, y: 7 })
    expect(Math.hypot(locked.x, locked.y)).toBeCloseTo(Math.hypot(3, 7), 9)
  })

  it('leaves a zero-length run alone', () => {
    expect(lockAngle(from, from)).toEqual(from)
  })
})

describe('hit testing', () => {
  it('prefers a corner to the wall it belongs to', () => {
    const hit = hitTest(PLAN, { x: 9.95, y: 0.05 }, 0.3)
    expect(hit?.pointIndex).not.toBeNull()
    expect(hit?.pathId).toBe('a')
  })

  it('finds the body of a wall away from its ends', () => {
    const hit = hitTest(PLAN, { x: 5, y: 0.1 }, 0.3)
    expect(hit?.pathId).toBe('a')
    expect(hit?.segmentIndex).toBe(0)
    expect(hit?.pointIndex).toBeNull()
  })

  it('finds nothing in open floor', () => {
    expect(hitTest(PLAN, { x: 5, y: 3 }, 0.3)).toBeNull()
  })

  it('picks the nearer of two walls', () => {
    const hit = hitTest(PLAN, { x: 9.8, y: 3 }, 0.5)
    expect(hit?.pathId).toBe('b')
  })
})

describe('positions along a path', () => {
  const corner: WallPath = {
    id: 'c', height: 2.8, closed: false,
    points: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }],
  }

  it('measures a fraction across the whole path, not one segment', () => {
    // Half of eight metres is the corner itself.
    expect(pointAlong(corner, 0.5)).toEqual({ x: 4, y: 0 })
    expect(pointAlong(corner, 0.25)).toEqual({ x: 2, y: 0 })
    expect(pointAlong(corner, 0.75)).toEqual({ x: 4, y: 2 })
  })

  it('turns a point back into the fraction it came from', () => {
    for (const t of [0.1, 0.5, 0.9]) {
      const at = pointAlong(corner, t)
      expect(at).toBeTruthy()
      if (at) expect(fractionAlong(corner, at)).toBeCloseTo(t, 6)
    }
  })

  it('finds an opening by its middle, which is half a width past its start', () => {
    const withDoor: WallPath = {
      ...corner,
      openings: [{ kind: 'door', t: 0.25, width: 0.8 }],
    }
    // Starts at 2 m along, so its middle is at 2.4 m along the south run.
    const hit = openingAt([withDoor], { x: 2.4, y: 0 }, 0.3)
    expect(hit?.index).toBe(0)
    expect(hit?.at.x).toBeCloseTo(2.4, 6)
  })
})
