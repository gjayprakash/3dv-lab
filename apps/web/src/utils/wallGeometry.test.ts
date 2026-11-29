import { describe, expect, it } from 'vitest'
import type { WallOpening, WallPath } from '@venue/shared'
import { buildWallGeometries, openingHeight } from './wallGeometry'
import { FOUR_ROOM_PLAN } from './tour/fixtures'

/** A 10 m wall along y = 0, tall enough to have something above a door. */
function wall(openings?: readonly WallOpening[]): WallPath {
  return {
    id: 'w',
    points: [{ x: 0, y: 0 }, { x: 10, y: 0 }],
    height: 3,
    closed: false,
    ...(openings ? { openings } : {}),
  }
}

/** Vertex count and extents, which is what "the geometry did not change" means. */
function shape(paths: readonly WallPath[]): { entries: number; vertices: number; box: number[] } {
  const built = buildWallGeometries(paths)
  let vertices = 0
  const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]
  for (const entry of built) {
    const position = entry.geometry.getAttribute('position')
    vertices += position.count
    entry.geometry.computeBoundingBox()
    const bounds = entry.geometry.boundingBox
    if (!bounds) continue
    box[0] = Math.min(box[0] as number, bounds.min.x)
    box[1] = Math.min(box[1] as number, bounds.min.y)
    box[2] = Math.min(box[2] as number, bounds.min.z)
    box[3] = Math.max(box[3] as number, bounds.max.x)
    box[4] = Math.max(box[4] as number, bounds.max.y)
    box[5] = Math.max(box[5] as number, bounds.max.z)
  }
  return { entries: built.length, vertices, box: box.map((n) => Math.round(n * 1e6) / 1e6) }
}

describe('openings cut the wall', () => {
  it('takes a hole out of the middle, leaving a piece either side', () => {
    const plain = shape([wall()])
    const cut = shape([wall([{ kind: 'door', t: 0.45, width: 0.9, height: 3 }])])
    // Two wall pieces where there was one. Full height, so no header.
    expect(cut.entries).toBe(1)
    expect(cut.vertices).toBeGreaterThan(plain.vertices)
    // The wall still spans the same ground.
    expect(cut.box).toEqual(plain.box)
  })

  it('leaves the opening its full width — the jambs are not extended', () => {
    // A cut end must not be pushed out by half the thickness the way a corner
    // is, or a 0.9 m door comes out 0.75 m wide.
    const built = buildWallGeometries([wall([{ kind: 'door', t: 0.4, width: 0.9, height: 3 }])], 0.2)
    const position = built[0]?.geometry.getAttribute('position')
    expect(position).toBeTruthy()
    if (!position) return
    // The gap runs from x = 4 to x = 4.9. No vertex may fall strictly inside it.
    let inside = 0
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i)
      if (x > 4.001 && x < 4.899) inside += 1
    }
    expect(inside).toBe(0)
  })

  it('builds a header over a door and none over a full-height arch', () => {
    const door = buildWallGeometries([wall([{ kind: 'door', t: 0.45, width: 0.9 }])])
    const arch = buildWallGeometries([wall([{ kind: 'arch', t: 0.45, width: 0.9 }])])
    expect(door.filter((entry) => entry.header === true)).toHaveLength(1)
    expect(arch.filter((entry) => entry.header === true)).toHaveLength(0)
    // Both entries carry the path id, so per-wall theming still finds them.
    expect(door.every((entry) => entry.pathId === 'w')).toBe(true)

    // The header sits on top of the opening, not on the floor.
    const header = door.find((entry) => entry.header === true)
    header?.geometry.computeBoundingBox()
    expect(header?.geometry.boundingBox?.min.y).toBeCloseTo(2.1, 5)
    expect(header?.geometry.boundingBox?.max.y).toBeCloseTo(3, 5)
  })

  it('clamps an opening wider than the wall rather than running off the end', () => {
    const cut = shape([wall([{ kind: 'gap', t: 0.5, width: 40 }])])
    // Everything from the halfway point is gone; the first half remains.
    expect(cut.entries).toBe(1)
    expect(cut.box[3]).toBeCloseTo(5, 5)
  })

  it('takes two holes out of one wall', () => {
    const cut = buildWallGeometries([
      wall([
        { kind: 'door', t: 0.2, width: 0.9, height: 3 },
        { kind: 'door', t: 0.6, width: 0.9, height: 3 },
      ]),
    ])
    const position = cut[0]?.geometry.getAttribute('position')
    if (!position) throw new Error('no geometry')
    const gaps = [
      [2, 2.9],
      [6, 6.9],
    ]
    for (const [from, to] of gaps) {
      let inside = 0
      for (let i = 0; i < position.count; i++) {
        const x = position.getX(i)
        if (x > (from as number) + 0.001 && x < (to as number) - 0.001) inside += 1
      }
      expect(inside).toBe(0)
    }
  })

  it('merges two openings that touch into one hole with one header', () => {
    const built = buildWallGeometries([
      wall([
        { kind: 'door', t: 0.3, width: 1 },
        { kind: 'door', t: 0.39, width: 1 },
      ]),
    ])
    expect(built.filter((entry) => entry.header === true)).toHaveLength(1)
  })
})

describe('plans that already exist render exactly as they did', () => {
  // `attachOpenings` only ever writes t = 0 or t = 1: it made a doorway by
  // splitting the polyline and left the record on one of the two pieces as a
  // marker for a gap that lies outside that piece. Cutting at those would cut
  // a hole where there already is one.
  const legacy = (id: string, points: WallPath['points'], t: 0 | 1): WallPath => ({
    id,
    points,
    height: 2.8,
    closed: false,
    openings: [{ kind: 'entrance', t, width: 0.9 }],
  })

  it('cuts nothing for an opening recorded at the end of its wall', () => {
    const points = [{ x: -5, y: 0 }, { x: 0, y: 0 }]
    const marked = shape([legacy('a', points, 1)])
    const bare = shape([{ id: 'a', points, height: 2.8, closed: false }])
    expect(marked).toEqual(bare)
  })

  it('cuts nothing for an opening recorded at the start of its wall', () => {
    const points = [{ x: 0, y: 0 }, { x: 5, y: 0 }]
    const marked = shape([legacy('b', points, 0)])
    const bare = shape([{ id: 'b', points, height: 2.8, closed: false }])
    expect(marked).toEqual(bare)
  })

  it('leaves a whole parsed plan untouched, vertex for vertex', () => {
    // The four-room fixture is the shape a parsed plan really has: walls split
    // either side of every doorway. Give every split end the marker the
    // pipeline would have written and nothing may move.
    const marked = FOUR_ROOM_PLAN.map((path, index) => ({
      ...path,
      openings: [{ kind: 'door' as const, t: (index % 2) as 0 | 1, width: 0.9 }],
    }))
    expect(shape(marked)).toEqual(shape(FOUR_ROOM_PLAN))
  })
})

describe('openingHeight', () => {
  it('gives a door a header and an arch none', () => {
    expect(openingHeight({ kind: 'door', t: 0.5, width: 0.9 }, 3)).toBe(2.1)
    expect(openingHeight({ kind: 'arch', t: 0.5, width: 2 }, 3)).toBeNull()
  })

  it('treats an opening as tall as the wall as full height', () => {
    // Otherwise it would emit a header of zero depth.
    expect(openingHeight({ kind: 'door', t: 0.5, width: 0.9, height: 2.5 }, 2.5)).toBeNull()
  })

  it('takes an explicit height over the default for its kind', () => {
    expect(openingHeight({ kind: 'arch', t: 0.5, width: 2, height: 2.4 }, 3)).toBe(2.4)
  })
})
