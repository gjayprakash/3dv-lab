import { describe, expect, it } from 'vitest'
import type { BriefWall } from '@venue/shared'
import { MIN_ROOM_INSCRIBED_M, cellCentre, isMain, rasterizeFloor, roomAt, roomView } from './floor'

const wall = (id: string, ax: number, ay: number, bx: number, by: number): BriefWall => ({ id, ax, ay, bx, by })

/**
 * A 16 x 8 m building: a 10 m hall on the left and a 6 m room on the right,
 * joined by a 1.2 m doorway in the partition at x = 2.
 */
const WALLS: BriefWall[] = [
  wall('s', -8, -4, 8, -4),
  wall('e', 8, -4, 8, 4),
  wall('n', 8, 4, -8, 4),
  wall('w', -8, 4, -8, -4),
  wall('p0', 2, -4, 2, -0.6),
  wall('p1', 2, 0.6, 2, 4),
]
const BOUNDS = { minX: -8, maxX: 8, minY: -4, maxY: 4 }

describe('rasterizeFloor', () => {
  it('stops the main room at a doorway instead of flooding through it', () => {
    const cells = rasterizeFloor(WALLS, BOUNDS, -3, 0)
    expect(isMain(cells, -3, 0)).toBe(true)
    expect(isMain(cells, 5, 0)).toBe(false)
    for (let index = 0; index < cells.main.length; index++) {
      if (cells.main[index] === 1) expect(cellCentre(cells, index).x).toBeLessThan(2)
    }
    expect(cells.mainBounds?.maxX ?? 0).toBeLessThanOrEqual(2.05)
    expect(cells.sideRooms).toBe(1)
    // Roughly the hall's floor less the clearance band along its walls.
    expect(cells.mainCount).toBeGreaterThan(200)
  })

  it('still reaches into the corners of its own room', () => {
    const cells = rasterizeFloor(WALLS, BOUNDS, -3, 0)
    // The first open cell in from the corner is one cell in from both walls.
    expect(isMain(cells, -7.25, -3.25)).toBe(true)
    expect(isMain(cells, -7.25, 3.25)).toBe(true)
    // Up to the partition on either side of the door.
    expect(isMain(cells, 1.25, -3.25)).toBe(true)
    expect(isMain(cells, 1.25, 3.25)).toBe(true)
  })

  it('takes the room the spawn stands in', () => {
    const cells = rasterizeFloor(WALLS, BOUNDS, 5, 0)
    expect(isMain(cells, 5, 0)).toBe(true)
    expect(isMain(cells, -3, 0)).toBe(false)
    expect(cells.sideRooms).toBe(1)
  })

  it('counts a room with no door at all', () => {
    // 5 x 3.4 m, sealed: big enough and wide enough to be a room regardless.
    const closed = [...WALLS.slice(0, 4), wall('box0', 2, 0.5, 7, 0.5), wall('box1', 7, 0.5, 7, 3.9), wall('box2', 2, 3.9, 2, 0.5)]
    const cells = rasterizeFloor(closed, BOUNDS, -3, 0)
    expect(isMain(cells, 5, 2.5)).toBe(false)
    expect(cells.sideRooms).toBe(1)
  })

  it('does not count open floor outside the building as a room', () => {
    // An L: the notch outside the building is open floor that reaches the edge.
    const ell = [
      wall('a', -8, -4, 8, -4),
      wall('b', 8, -4, 8, 0),
      wall('c', 8, 0, 0, 0),
      wall('d', 0, 0, 0, 4),
      wall('e', 0, 4, -8, 4),
      wall('f', -8, 4, -8, -4),
    ]
    const cells = rasterizeFloor(ell, BOUNDS, -4, 0)
    expect(cells.sideRooms).toBe(0)
    expect(isMain(cells, 4, 2)).toBe(false)
  })
})

describe('the room graph', () => {
  it('names every room, main first and the rest by descending area', () => {
    // The hall, plus three 6 x 4 m rooms down the right.
    const tall = { minX: -8, maxX: 8, minY: -6, maxY: 6 }
    const walls = [
      wall('s', -8, -6, 8, -6),
      wall('e', 8, -6, 8, 6),
      wall('n', 8, 6, -8, 6),
      wall('w', -8, 6, -8, -6),
      wall('p', 2, -6, 2, 6),
      wall('q0', 2, -2, 8, -2),
      wall('q1', 2, 2, 8, 2),
    ]
    const cells = rasterizeFloor(walls, tall, -3, 0)
    expect(cells.rooms.map((room) => room.id)).toEqual(['main', 'room-1', 'room-2', 'room-3'])
    expect(cells.sideRooms).toBe(3)

    const areas = cells.rooms.map((room) => room.areaM2)
    for (let index = 1; index < areas.length; index++) {
      expect(areas[index - 1] as number).toBeGreaterThanOrEqual(areas[index] as number)
    }
    // Each side room holds the point at its own centre and none of the others.
    expect(roomAt(cells, 5, -4)?.id).toBe(cells.rooms.find((room) => room.centroid.y < -2)?.id)
    expect(roomAt(cells, -3, 0)?.id).toBe('main')
    // Nothing is claimed twice.
    for (let index = 0; index < cells.open.length; index++) {
      const owners = cells.rooms.filter((room) => room.mask[index] === 1)
      expect(owners.length).toBeLessThanOrEqual(1)
    }
  })

  it('finds the doorway between two rooms, and the way in from outside', () => {
    const cells = rasterizeFloor(WALLS, BOUNDS, -3, 0)
    const [hall, side] = cells.rooms
    expect(hall && side).toBeTruthy()
    const door = hall?.doors.find((entry) => entry.toRoomId === side?.id)
    expect(door).toBeTruthy()
    // The 1.2 m gap in the partition at x = 2, y = 0 — within a cell either way.
    expect(door?.x ?? 0).toBeCloseTo(2, 0)
    expect(Math.abs(door?.y ?? 9)).toBeLessThan(0.6)
    expect(door?.widthM ?? 0).toBeGreaterThanOrEqual(1)
    expect(door?.widthM ?? 0).toBeLessThanOrEqual(2.6)
    // And it points out of the hall, towards the side room.
    expect(door?.nx ?? 0).toBeGreaterThan(0.5)
    // A sealed building has no way out.
    expect(hall?.doors.some((entry) => entry.toRoomId === 'outside')).toBe(false)
  })

  it('measures a 2 m archway as wider than a 1.2 m door', () => {
    const arched = [...WALLS.slice(0, 4), wall('p0', 2, -4, 2, -1), wall('p1', 2, 1, 2, 4)]
    const cells = rasterizeFloor(arched, BOUNDS, -3, 0)
    const arch = cells.rooms[0]?.doors[0]
    expect(arch?.toRoomId).toBe('room-1')
    expect(arch?.widthM ?? 0).toBeCloseTo(2, 0)
    const narrow = rasterizeFloor(WALLS, BOUNDS, -3, 0).rooms[0]?.doors[0]
    expect(narrow?.widthM ?? 0).toBeCloseTo(1.2, 0)
    expect(arch?.widthM ?? 0).toBeGreaterThan(narrow?.widthM ?? 99)
  })

  it('reads two halls joined by anything wider as one room', () => {
    // Past 2.2 m a person stands 1.2 m clear in the opening itself, and the
    // rooms either side are one space with a pinch in the middle.
    const wide = [...WALLS.slice(0, 4), wall('p0', 2, -4, 2, -1.5), wall('p1', 2, 1.5, 2, 4)]
    const cells = rasterizeFloor(wide, BOUNDS, -3, 0)
    expect(cells.rooms).toHaveLength(1)
    expect(isMain(cells, 5, 0)).toBe(true)
  })

  it('reports the way in from the street on a building left open', () => {
    // The south wall stops short, so the hall opens onto the ground outside.
    const open = [
      wall('s', -8, -4, 3, -4),
      wall('e', 8, -4, 8, 4),
      wall('n', 8, 4, -8, 4),
      wall('w', -8, 4, -8, -4),
    ]
    const cells = rasterizeFloor(open, BOUNDS, -3, 0)
    expect(cells.rooms).toHaveLength(1)
    const outside = cells.rooms[0]?.doors.filter((door) => door.toRoomId === 'outside') ?? []
    expect(outside.length).toBeGreaterThan(0)
    expect(outside[0]?.widthM ?? 0).toBeGreaterThan(1)
  })

  it('gives each room a view that reads as the main room to everything downstream', () => {
    const cells = rasterizeFloor(WALLS, BOUNDS, -3, 0)
    const side = cells.rooms[1]
    expect(side).toBeTruthy()
    if (!side) return
    const view = roomView(cells, side)
    expect(isMain(view, 5, 0)).toBe(true)
    expect(isMain(view, -3, 0)).toBe(false)
    expect(view.mainCount).toBe(side.cellCount)
    expect(view.mainBounds?.minX ?? 0).toBeGreaterThanOrEqual(2)
    // The grid itself is shared, not copied.
    expect(view.open).toBe(cells.open)
  })
})

describe('a room has to earn the name', () => {
  const SHELL = [
    wall('s', -8, -4, 8, -4),
    wall('e', 8, -4, 8, 4),
    wall('n', 8, 4, -8, 4),
    wall('w', -8, 4, -8, -4),
  ]

  it('reads a field of free-standing stubs as one room, not a dozen', () => {
    // Short walls that enclose nothing: the floor between them is still floor.
    const stubs = [
      ...SHELL,
      wall('t0', -4, -2, -4, 0),
      wall('t1', -1, -2, -1, 0),
      wall('t2', 2, -2, 2, 0),
      wall('t3', -4, 1, -2, 1),
      wall('t4', 0, 1, 2, 1),
      wall('t5', 4, -1, 4, 1),
    ]
    const cells = rasterizeFloor(stubs, BOUNDS, -6, -3)
    expect(cells.rooms).toHaveLength(1)
    expect(cells.survey.islands).toBeGreaterThan(1)
    // And the hall keeps the floor those pockets were holding.
    expect(cells.rooms[0]?.areaM2 ?? 0).toBeGreaterThan(80)
  })

  it('counts two genuine side rooms as two', () => {
    const walls = [
      ...SHELL,
      wall('p', 2, -4, 2, 4),
      wall('q', 2, 0.4, 8, 0.4),
    ]
    const cells = rasterizeFloor(walls, BOUNDS, -3, 0)
    expect(cells.rooms.map((room) => room.id)).toEqual(['main', 'room-1', 'room-2'])
  })

  it('never calls a sliver a room, however long it is', () => {
    // 0.8 m between two 12 m walls: nearly 10 m² and not a room.
    const sliver = [
      ...SHELL,
      wall('a', -2, -4, -2, 3),
      wall('b', -1.2, -4, -1.2, 3),
    ]
    const cells = rasterizeFloor(sliver, BOUNDS, -5, 0)
    for (const room of cells.rooms) expect(room.inscribedM).toBeGreaterThanOrEqual(MIN_ROOM_INSCRIBED_M)
    // The gap is walkable floor, so it belongs to whichever room it opens onto.
    expect(cells.rooms.length).toBeLessThanOrEqual(2)
  })

  it('leaves no floor inside the building unowned', () => {
    const walls = [...SHELL, wall('p0', 2, -4, 2, -0.6), wall('p1', 2, 0.6, 2, 4)]
    const cells = rasterizeFloor(walls, BOUNDS, -3, 0)
    const owned = new Uint8Array(cells.open.length)
    for (const room of cells.rooms) for (let index = 0; index < owned.length; index++) if (room.mask[index] === 1) owned[index] = 1
    // Every open cell reachable from the spawn is some room's floor.
    let loose = 0
    for (let index = 0; index < cells.open.length; index++) {
      if (cells.open[index] === 1 && owned[index] === 0) loose += 1
    }
    expect(loose).toBe(0)
  })

  it('says what it decided and why', () => {
    const walls = [...SHELL, wall('b0', 4, 1, 7, 1), wall('b1', 7, 1, 7, 3), wall('b2', 4, 3, 4, 1)]
    const cells = rasterizeFloor(walls, BOUNDS, -3, 0)
    expect(cells.survey.rooms[0]?.id).toBe('main')
    expect(cells.survey.rooms[0]?.areaM2 ?? 0).toBeGreaterThan(50)
    // The 3 x 2 m box is too narrow to be a room and says so.
    expect(cells.survey.rejected.length).toBeGreaterThan(0)
    expect(cells.survey.rejected[0]?.inscribedM ?? 9).toBeLessThan(MIN_ROOM_INSCRIBED_M)
  })
})
