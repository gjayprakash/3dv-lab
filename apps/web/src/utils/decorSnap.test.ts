import { describe, expect, it } from 'vitest'
import type { BriefWall } from '@venue/shared'
import type { DecorDefinition, PlacedDecor } from '../types/venue'
import { gatherSnapTargets, GRID_M, snapDecor, snapTurn, WALL_STANDOFF_M } from './decorSnap'

/** A wall along y = 0 from x = −5 to x = 5. */
const WALL: BriefWall = { id: 'w', ax: -5, ay: 0, bx: 5, by: 0 }
const HALF = { w: 0.3, d: 0.3 }
const ctx = (over: Partial<Parameters<typeof snapDecor>[1]> = {}) => ({
  walls: [] as BriefWall[], neighbours: [], scale: 50, ...over,
})
const near = (x: number, y: number, halfW = 0.3, halfD = 0.3) => ({ id: `n${x}:${y}`, x, y, halfW, halfD })

describe('snapping to a wall', () => {
  it('stands a floor piece a standoff clear of it', () => {
    const out = snapDecor({ x: 0, y: 0.34 }, ctx({ walls: [WALL] }), { half: HALF })
    expect(out.kind).toBe('wall')
    expect(out.y).toBeCloseTo(HALF.d + WALL_STANDOFF_M, 9)
    // The wall it caught on is the thing to draw.
    expect(out.guides).toEqual([{ kind: 'wall', ax: -5, ay: 0, bx: 5, by: 0 }])
  })

  it('puts a wall piece flush against it', () => {
    const out = snapDecor({ x: 1, y: 0.1 }, ctx({ walls: [WALL] }), { half: HALF, mount: 'wall' })
    expect(out.kind).toBe('wall')
    expect(out.y).toBeCloseTo(0, 9)
    expect(out.x).toBeCloseTo(1, 9)
  })

  it('lends the piece the wall’s angle, facing out of it', () => {
    const out = snapDecor({ x: 0, y: 0.1 }, ctx({ walls: [WALL] }), { half: HALF, mount: 'wall' })
    // Standing on the far side, it faces away from the wall.
    expect(out.rotationY).toBeCloseTo(0, 6)
  })

  it('keeps to the side the piece came from', () => {
    const above = snapDecor({ x: 0, y: 0.34 }, ctx({ walls: [WALL] }), { half: HALF })
    const below = snapDecor({ x: 0, y: -0.34 }, ctx({ walls: [WALL] }), { half: HALF })
    expect(above.y).toBeGreaterThan(0)
    expect(below.y).toBeLessThan(0)
  })
})

describe('snapping to a neighbour', () => {
  it('centres one piece on another', () => {
    const out = snapDecor({ x: 2.02, y: 3.01 }, ctx({ neighbours: [near(2, 3)] }), { half: HALF })
    expect(out.kind).toBe('centre')
    expect(out).toMatchObject({ x: 2, y: 3 })
  })

  it('sets a piece against a neighbour’s edge', () => {
    // Just right of a neighbour at the origin: edge-to-edge is x = 0.6.
    const out = snapDecor({ x: 0.62, y: 0 }, ctx({ neighbours: [near(0, 0)] }), { half: HALF })
    expect(out.kind).toBe('edge')
    expect(out.x).toBeCloseTo(0.6, 9)
    // The guide is the line the two now share, not the piece's own centre.
    expect(out.guides).toEqual([{ kind: 'edge', ax: 0.3, ay: -0.3, bx: 0.3, by: 0.3 }])
  })

  it('takes the middle over the edge when both are in reach', () => {
    const out = snapDecor({ x: 0.03, y: 0 }, ctx({ neighbours: [near(0, 0)] }), { half: HALF })
    expect(out.kind).toBe('centre')
  })
})

describe('alignment, which is the one people miss', () => {
  it('lines a piece up with its neighbours and says where the line runs', () => {
    const out = snapDecor({ x: 4.03, y: 1 }, ctx({ neighbours: [near(4, -2), near(4, 5)] }), { half: HALF })
    expect(out.kind).toBe('align')
    expect(out.x).toBe(4)
    const guide = out.guides.find((entry) => entry.ax === entry.bx)
    expect(guide?.ax).toBe(4)
    // The line runs through the furthest pieces it joins.
    expect(guide?.ay).toBe(-2)
    expect(guide?.by).toBe(5)
  })

  it('lines up on both axes at once, which a grid of tables needs', () => {
    const out = snapDecor({ x: 2.02, y: 6.02 }, ctx({ neighbours: [near(2, 0), near(9, 6)] }), { half: HALF })
    expect(out.kind).toBe('align')
    expect(out.x).toBe(2)
    expect(out.y).toBe(6)
    expect(out.guides).toHaveLength(2)
  })

  it('draws no guide when nothing lines up', () => {
    // Neither axis shared, and far from the neighbour's edges.
    expect(snapDecor({ x: 4.93, y: 3.77 }, ctx({ neighbours: [near(1, 1)] }), { half: HALF }).guides).toHaveLength(0)
  })
})

describe('the grid, and none of it', () => {
  it('falls to the grid when nothing else is near', () => {
    const out = snapDecor({ x: 3.01, y: 2.01 }, ctx(), { half: HALF })
    expect(out.kind).toBe('grid')
    expect(out.x).toBeCloseTo(3, 9)
  })

  it('leaves the cursor alone when even the grid is far', () => {
    // Half a step from a grid line, zoomed right in.
    expect(snapDecor({ x: 3.025, y: 2 }, ctx({ scale: 4000 }), { half: HALF }).kind).toBe('free')
  })

  it('measures its reach in screen pixels, not metres', () => {
    // 2 cm off a grid line: out of reach zoomed in, caught zoomed out.
    const at = { x: 3.02, y: 2 }
    expect(snapDecor(at, ctx({ scale: 2000 }), { half: HALF }).kind).toBe('free')
    expect(snapDecor(at, ctx({ scale: 20 }), { half: HALF }).kind).toBe('grid')
  })

  it('does nothing at all while Alt is held', () => {
    const out = snapDecor({ x: 0, y: 0.05 }, ctx({ walls: [WALL] }), { half: HALF, enabled: false })
    expect(out).toEqual({ x: 0, y: 0.05, kind: 'free', guides: [] })
  })

  it('snaps to a twentieth of a metre', () => {
    expect(GRID_M).toBe(0.05)
  })
})

describe('gathering what is nearby', () => {
  const item = (id: string, x: number, z: number, visible = true): PlacedDecor =>
    ({ id, decorId: 'd', name: id, position: [x, 0, z], rotationY: 0, scale: 1, visible,
       colors: {}, lightIntensity: 0 }) as unknown as PlacedDecor
  const byId = (): DecorDefinition => ({ footprint: [1, 1] }) as unknown as DecorDefinition

  it('leaves out the piece being dragged, the hidden and the far away', () => {
    const all = [item('me', 0, 0), item('near', 1, 0), item('hidden', 2, 0, false), item('far', 40, 0)]
    const targets = gatherSnapTargets(all, 'me', byId, { x: 0, y: 0 })
    expect(targets.map((t) => t.id)).toEqual(['near'])
  })

  it('measures a neighbour’s half-size including its scale', () => {
    const big = { ...item('big', 1, 0), scale: 3 } as PlacedDecor
    const [target] = gatherSnapTargets([big], 'me', byId, { x: 0, y: 0 })
    expect(target?.halfW).toBe(1.5)
  })
})

describe('turning', () => {
  it('steps to fifteen degrees', () => {
    expect(snapTurn((20 * Math.PI) / 180)).toBeCloseTo((15 * Math.PI) / 180, 9)
  })

  it('locks hard to square when nearly square', () => {
    expect(snapTurn((88 * Math.PI) / 180)).toBeCloseTo(Math.PI / 2, 9)
    expect(snapTurn((3 * Math.PI) / 180)).toBeCloseTo(0, 9)
  })
})
