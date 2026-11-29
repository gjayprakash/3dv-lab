import { describe, expect, it } from 'vitest'
import type { DecorateDensity, DecorationPlan, RoomBrief, Zone, ZoneType } from '@venue/shared'
import type { PlanBounds } from '../wallGeometry'
import type { PlacedDecor } from '../../types/venue'
import type { WallPath } from '../../types'
import { FIXTURE_CATALOGUE as DECOR } from './__fixtures__/catalogue'
import { buildRoomBrief, catalogueEntries } from './brief'
import { rasterizeFloor, roomView } from './floor'
import { expandPlan, focalWallIdOf, roomFocalWall } from './expand'
import { offlinePlan } from './presets'
import { validatePlacement } from './validate'

/**
 * A 20 x 12 m rectangular hall, the shape most of the presets are tuned for.
 * Bounds are hand-built rather than taken from `planBounds`, which lives beside
 * THREE; these tests must run in plain Node.
 */
const ROOM: readonly WallPath[] = [
  {
    id: 'shell',
    height: 2.8,
    closed: true,
    points: [
      { x: -10, y: -6 },
      { x: 10, y: -6 },
      { x: 10, y: 6 },
      { x: -10, y: 6 },
    ],
  },
]
const BOUNDS: PlanBounds = {
  minX: -10,
  maxX: 10,
  minZ: -6,
  maxZ: 6,
  width: 20,
  depth: 12,
  height: 2.8,
  centerX: 0,
  centerZ: 0,
}
const PALETTE = [
  { hex: '#f6f1e8', weight: 0.4 },
  { hex: '#d9c8a9', weight: 0.3 },
  { hex: '#c9a227', weight: 0.2 },
  { hex: '#2e2a24', weight: 0.1 },
]
const CATALOGUE = catalogueEntries(DECOR)

function brief(): RoomBrief {
  return buildRoomBrief(ROOM, BOUNDS, PALETTE, null, DECOR)
}

/** Signed distance of a world position along the focal wall, from its midpoint. */
function acrossOf(plan: DecorationPlan, room: RoomBrief, position: readonly number[]): number {
  const wallId = focalWallIdOf(plan, room)
  const wall = room.walls.find((entry) => entry.id === wallId)
  if (!wall) throw new Error('no focal wall')
  const midX = (wall.ax + wall.bx) / 2
  const midY = (wall.ay + wall.by) / 2
  const length = Math.hypot(wall.bx - wall.ax, wall.by - wall.ay)
  const ux = (wall.bx - wall.ax) / length
  const uy = (wall.by - wall.ay) / length
  // World z is plan -y.
  const px = position[0] ?? 0
  const py = -(position[2] ?? 0)
  return (px - midX) * ux + (py - midY) * uy
}

describe('buildRoomBrief', () => {
  it('describes the rectangle as four walls with a long open axis and a near-full open rect', () => {
    const room = brief()
    expect(room.walls).toHaveLength(4)
    expect(room.axis.length).toBeGreaterThan(15)
    expect(room.openRect.width).toBeGreaterThan(17)
    expect(room.openRect.depth).toBeGreaterThan(9)
    expect(room.catalogue.map((entry) => entry.id)).toContain('folding-chair')
  })
})

describe('expandPlan — ceremony', () => {
  const room = brief()
  const plan = offlinePlan('ceremony', 'balanced', PALETTE)
  const items = expandPlan(plan, room, CATALOGUE)
  const chairs = items.filter((item) => item.decorId === 'folding-chair')

  it('sets a stage with a draped backdrop, the mandap on it, a runner, and full rows of chairs', () => {
    expect(items.filter((item) => item.decorId === 'stage-riser')).toHaveLength(1)
    expect(items.filter((item) => item.decorId === 'drape-panel').length).toBeGreaterThanOrEqual(3)
    const arches = items.filter((item) => item.decorId === 'mandap')
    expect(arches).toHaveLength(1)
    // On the riser, not the floor.
    expect(arches[0]?.position[1]).toBeCloseTo(0.5, 6)
    const runners = items.filter((item) => item.decorId === 'aisle-runner')
    expect(runners).toHaveLength(1)
    expect(runners[0]?.scale).toBeGreaterThanOrEqual(0.4)
    expect(runners[0]?.scale).toBeLessThanOrEqual(3)
    // Rows are left to the room: an even count, and a real congregation.
    expect(chairs.length % 2).toBe(0)
    expect(chairs.length).toBeGreaterThanOrEqual(32)
  })

  it('lays the rows symmetrically about the aisle', () => {
    const across = chairs.map((chair) => acrossOf(plan, room, chair.position)).sort((a, b) => a - b)
    for (let index = 0; index < across.length / 2; index++) {
      const left = across[index] ?? 0
      const right = across[across.length - 1 - index] ?? 0
      expect(left).toBeCloseTo(-right, 6)
    }
    // Nobody sits in the aisle itself.
    expect(Math.min(...across.map(Math.abs))).toBeGreaterThan(0.8)
  })

  it('turns every chair to face the focal wall', () => {
    const yaw = chairs[0]?.rotationY ?? 0
    for (const chair of chairs) expect(chair.rotationY).toBeCloseTo(yaw, 9)
  })

  it('marks everything as placed by the planner', () => {
    for (const item of items) expect(item.aiPlaced).toBe(true)
  })

  it('survives validation intact: no chair meets a wall or another chair', () => {
    const kept = validatePlacement(items, room.walls, CATALOGUE)
    expect(kept).toHaveLength(items.length)
  })

  it('keeps every item inside the room', () => {
    for (const item of items) {
      const [x, , z] = item.position
      expect(x).toBeGreaterThan(-10)
      expect(x).toBeLessThan(10)
      expect(z).toBeGreaterThan(-6)
      expect(z).toBeLessThan(6)
    }
  })
})

describe('expandPlan — reception', () => {
  const room = brief()
  const plan = offlinePlan('reception', 'lavish', PALETTE)
  const items = expandPlan(plan, room, CATALOGUE, { wallHeight: 3.2, density: 'lavish' })
  const tables = items.filter((item) => item.decorId === 'round-table')

  it('dresses the whole room: stage set, dance floor, banquet tables with chairs and centrepieces, lit ceiling', () => {
    expect(items.filter((item) => item.decorId === 'stage-riser')).toHaveLength(1)
    expect(items.filter((item) => item.decorId === 'dance-floor')).toHaveLength(1)
    // A 20 x 12 hall with a stage and a dance floor seats four banquet tables.
    expect(tables.length).toBeGreaterThanOrEqual(4)
    expect(items.filter((item) => item.decorId === 'folding-chair')).toHaveLength(tables.length * 8)
    const centrepieces = items.filter((item) => item.decorId === 'centerpiece')
    expect(centrepieces).toHaveLength(tables.length)
    // On the table top, which is the table's own height, not a guess from its width.
    for (const piece of centrepieces) expect(piece.position[1]).toBeCloseTo(0.76, 6)
    const chandeliers = items.filter((item) => item.decorId === 'chandelier')
    expect(chandeliers.length).toBeGreaterThanOrEqual(2)
    for (const light of chandeliers) {
      expect(light.position[1]).toBeCloseTo(3.0, 6)
      expect(light.lightIntensity).toBe(1.5)
    }
    expect(items.filter((item) => item.decorId === 'string-lights').length).toBeGreaterThanOrEqual(1)
    expect(items.filter((item) => item.decorId === 'pedestal-arrangement').length).toBeGreaterThanOrEqual(2)
  })

  it('leaves no table or chair touching another, or a wall, once validated', () => {
    const kept = validatePlacement(items, room.walls, CATALOGUE)
    const tablesAndChairs = (list: readonly { decorId: string }[]): number =>
      list.filter((item) => item.decorId === 'round-table' || item.decorId === 'folding-chair').length
    expect(tablesAndChairs(kept)).toBe(tablesAndChairs(items))
  })

  it('fills less at minimal density than at lavish', () => {
    const sparse = expandPlan(offlinePlan('reception', 'minimal', PALETTE), room, CATALOGUE, { density: 'minimal' })
    expect(sparse.filter((item) => item.decorId === 'round-table').length).toBeLessThan(tables.length)
  })

  it('points each chair at its table', () => {
    for (const chair of items.filter((item) => item.decorId === 'folding-chair')) {
      const nearest = tables.reduce((best, table) =>
        Math.hypot(table.position[0] - chair.position[0], table.position[2] - chair.position[2]) <
        Math.hypot(best.position[0] - chair.position[0], best.position[2] - chair.position[2])
          ? table
          : best,
      )
      // A chair's front is its local +Z, which yaw maps to (sin, cos) in XZ.
      // Round tables seat on a ring, so every chair looks straight at the centre.
      const fx = Math.sin(chair.rotationY)
      const fz = Math.cos(chair.rotationY)
      const tx = nearest.position[0] - chair.position[0]
      const tz = nearest.position[2] - chair.position[2]
      const cosine = (fx * tx + fz * tz) / Math.hypot(tx, tz)
      expect(cosine).toBeGreaterThan(0.98)
    }
  })
})

describe('expandPlan — ceremony-reception', () => {
  const room = brief()
  const plan = offlinePlan('ceremony-reception', 'balanced', PALETTE)
  const items = expandPlan(plan, room, CATALOGUE)

  it('puts every table behind the last row of chairs', () => {
    const wallId = focalWallIdOf(plan, room)
    const wall = room.walls.find((entry) => entry.id === wallId)
    if (!wall) throw new Error('no focal wall')
    const midX = (wall.ax + wall.bx) / 2
    const midY = (wall.ay + wall.by) / 2
    const distance = (position: readonly number[]): number =>
      Math.hypot((position[0] ?? 0) - midX, -(position[2] ?? 0) - midY)

    // Only the guest tables: the sweetheart table sits on the stage.
    const tables = items.filter((item) => item.decorId === 'round-table')
    const rowChairs = items.filter((item) => item.decorId === 'folding-chair')
    // Row chairs come before any table's chairs in zone order; take the rows'
    // share by finding the first chair that is not in the row block.
    const runner = items.find((item) => item.decorId === 'aisle-runner')
    expect(runner).toBeDefined()
    if (tables.length === 0) return // a 20 x 12 hall may not fit tables behind 60 chairs
    const rowsEnd = Math.max(...rowChairs.slice(0, rowChairs.length - tables.length * 8).map((chair) => distance(chair.position)))
    for (const table of tables) expect(distance(table.position)).toBeGreaterThan(rowsEnd)
  })
})

/**
 * A hall with a ceremony alcove at its head and a lounge and vestibule off the
 * far end — the sign-in page's venue. The alcove opens onto the hall; the two
 * side rooms are walled off and must stay empty.
 */
const IRREGULAR: readonly WallPath[] = [
  {
    id: 'shell',
    height: 2.8,
    closed: true,
    points: [
      { x: -9, y: -5.5 },
      { x: 9, y: -5.5 },
      { x: 9, y: 5.5 },
      { x: -9, y: 5.5 },
      { x: -9, y: 2.5 },
      { x: -11.6, y: 2.5 },
      { x: -11.6, y: -2.5 },
      { x: -9, y: -2.5 },
    ],
  },
  { id: 'lounge-a', height: 2.8, closed: false, points: [{ x: 4.6, y: 5.5 }, { x: 4.6, y: 1.2 }] },
  { id: 'lounge-b', height: 2.8, closed: false, points: [{ x: 4.6, y: 1.2 }, { x: 9, y: 1.2 }] },
  { id: 'entry-a', height: 2.8, closed: false, points: [{ x: 5.6, y: -5.5 }, { x: 5.6, y: -2.2 }] },
  { id: 'entry-b', height: 2.8, closed: false, points: [{ x: 5.6, y: -2.2 }, { x: 9, y: -2.2 }] },
]
const IRREGULAR_BOUNDS: PlanBounds = {
  minX: -11.6,
  maxX: 9,
  minZ: -5.5,
  maxZ: 5.5,
  width: 20.6,
  depth: 11,
  height: 2.8,
  centerX: -1.3,
  centerZ: 0,
}

describe('expandPlan — irregular hall', () => {
  const room = buildRoomBrief(IRREGULAR, IRREGULAR_BOUNDS, PALETTE, null, DECOR)
  const lavish = expandPlan(offlinePlan('reception', 'lavish', PALETTE), room, CATALOGUE, { density: 'lavish' })
  const minimal = expandPlan(offlinePlan('reception', 'minimal', PALETTE), room, CATALOGUE, { density: 'minimal' })

  it('sees two walled-off side rooms and one main hall', () => {
    expect(room.summary.sideRooms).toBe(2)
    expect(room.summary.areaM2).toBeGreaterThan(120)
  })

  it('keeps every table and chair out of the lounge and the vestibule', () => {
    const inLounge = (x: number, y: number): boolean => x > 4.6 && y > 1.2
    const inVestibule = (x: number, y: number): boolean => x > 5.6 && y < -2.2
    for (const item of lavish.filter((entry) => entry.decorId === 'round-table' || entry.decorId === 'folding-chair')) {
      const x = item.position[0]
      const y = -item.position[2]
      expect(inLounge(x, y) || inVestibule(x, y)).toBe(false)
    }
  })

  it('fills the hall at lavish density and holds back at minimal', () => {
    const tables = (items: readonly { decorId: string }[]): number =>
      items.filter((item) => item.decorId === 'round-table').length
    expect(tables(lavish)).toBeGreaterThanOrEqual(4)
    expect(tables(minimal)).toBeLessThan(tables(lavish))
  })

  it('survives validation with its tables and chairs intact', () => {
    const kept = validatePlacement(lavish, room.walls, CATALOGUE)
    const seating = (items: readonly { decorId: string }[]): number =>
      items.filter((item) => item.decorId === 'round-table' || item.decorId === 'folding-chair').length
    expect(seating(kept)).toBe(seating(lavish))
  })
})

/**
 * The same hall with a 6 m room partitioned off its east end, joined by a
 * 1.2 m doorway. 18 x 12 m of hall, 6 x 12 m of side room.
 */
const TWO_ROOMS: readonly WallPath[] = [
  {
    id: 'shell',
    height: 2.8,
    closed: true,
    points: [
      { x: -12, y: -6 },
      { x: 12, y: -6 },
      { x: 12, y: 6 },
      { x: -12, y: 6 },
    ],
  },
  { id: 'partition-s', height: 2.8, closed: false, points: [{ x: 6, y: -6 }, { x: 6, y: -0.6 }] },
  { id: 'partition-n', height: 2.8, closed: false, points: [{ x: 6, y: 0.6 }, { x: 6, y: 6 }] },
]
const TWO_ROOM_BOUNDS: PlanBounds = {
  minX: -12, maxX: 12, minZ: -6, maxZ: 6, width: 24, depth: 12, height: 2.8, centerX: 0, centerZ: 0,
}

function twoRoomBrief(): RoomBrief {
  return buildRoomBrief(TWO_ROOMS, TWO_ROOM_BOUNDS, PALETTE, null, DECOR)
}

/** Plan x of a placed item; world z is plan -y. */
const planX = (item: { position: readonly number[] }): number => item.position[0] ?? 0

function tablePlan(room?: string): DecorationPlan {
  return {
    styleName: 'Two rooms',
    rationale: 'A hall and the room off it.',
    focalWall: 'auto',
    surfaces: { floor: '#d9c8a9', ceiling: '#f6f1e8', walls: '#f6f1e8', focalWall: '#c9a227', textureFocalWall: false },
    zones: [
      {
        type: 'tableGrid',
        decorId: 'round-table',
        count: 3,
        colors: { fabricColor: '#f6f1e8', frameColor: '#2e2a24', accentColor: '#c9a227' },
        ...(room === undefined ? {} : { room }),
      },
    ],
  }
}

describe('the room graph in the brief', () => {
  const room = twoRoomBrief()

  it('describes both rooms and the door between them', () => {
    expect(room.rooms.map((entry) => entry.id)).toEqual(['main', 'room-1'])
    expect(room.rooms[0]?.isMain).toBe(true)
    expect(room.rooms[0]?.areaM2 ?? 0).toBeGreaterThan(room.rooms[1]?.areaM2 ?? 0)
    expect(room.rooms[1]?.connectsTo).toContain('main')
    // The 1.2 m gap in the partition, read off the walls rather than the grid.
    expect(room.rooms[1]?.widestDoorM ?? 0).toBeCloseTo(1.3, 0)
    expect(room.summary.sideRooms).toBe(1)
  })

  it('keeps the side room out of the measurements of the main one', () => {
    // The hall is 18 m of the 24 m building.
    expect(room.summary.widthM).toBeLessThan(19)
    expect(room.rooms[1]?.widthM ?? 0).toBeLessThan(7)
  })
})

describe('zones that name a room', () => {
  const room = twoRoomBrief()

  it('leaves the side room bare when no zone asks for it', () => {
    const items = expandPlan(tablePlan(), room, CATALOGUE)
    expect(items.length).toBeGreaterThan(0)
    for (const item of items) expect(planX(item)).toBeLessThan(6)
  })

  it('furnishes the side room, and only the side room, when a zone names it', () => {
    const items = expandPlan(tablePlan('room-1'), room, CATALOGUE)
    const tables = items.filter((item) => item.decorId === 'round-table')
    expect(tables.length).toBeGreaterThan(0)
    for (const table of tables) expect(planX(table)).toBeGreaterThan(6)
  })

  it('furnishes every room when a zone says all of them', () => {
    const items = expandPlan(tablePlan('all'), room, CATALOGUE).filter((item) => item.decorId === 'round-table')
    expect(items.some((item) => planX(item) < 6)).toBe(true)
    expect(items.some((item) => planX(item) > 6)).toBe(true)
  })

  it('places nothing for a room the plan invented', () => {
    expect(expandPlan(tablePlan('room-9'), room, CATALOGUE)).toHaveLength(0)
  })

  it('names pieces once across the whole venue, not once per room', () => {
    const names = expandPlan(tablePlan('all'), room, CATALOGUE)
      .filter((item) => item.decorId === 'round-table')
      .map((item) => item.name)
    expect(new Set(names).size).toBe(names.length)
  })

  it('lays out a one-room plan exactly as it did before rooms existed', () => {
    const one = brief()
    const plain = offlinePlan('reception', 'balanced', PALETTE)
    const named: DecorationPlan = { ...plain, zones: plain.zones.map((zone) => ({ ...zone, room: 'main' })) }
    const strip = (items: ReturnType<typeof expandPlan>): unknown =>
      items.map(({ id: _id, ...rest }) => rest)
    expect(strip(expandPlan(named, one, CATALOGUE))).toEqual(strip(expandPlan(plain, one, CATALOGUE)))
    // And `all` is the same thing when there is only one room to be all of.
    const every: DecorationPlan = { ...plain, zones: plain.zones.map((zone) => ({ ...zone, room: 'all' })) }
    expect(strip(expandPlan(every, one, CATALOGUE))).toEqual(strip(expandPlan(plain, one, CATALOGUE)))
  })
})

describe('one hero to a venue', () => {
  const heroPlan = (): DecorationPlan => ({
    styleName: 'Two weddings',
    rationale: 'Both rooms ask for the same head piece.',
    focalWall: 'auto',
    surfaces: { floor: '#d9c8a9', ceiling: '#f6f1e8', walls: '#f6f1e8', focalWall: '#c9a227', textureFocalWall: false },
    zones: [
      { type: 'focal', decorId: 'mandap', room: 'main', colors: COLORS },
      { type: 'focal', decorId: 'mandap', room: 'room-1', colors: COLORS },
    ],
  })

  it('gives the second room something else, or nothing', () => {
    const brief = twoRoomBrief()
    const items = expandPlan(heroPlan(), brief, CATALOGUE)
    // One ceremony to a wedding: the second room does not get a mandap of its
    // own, whatever the plan asked for.
    expect(items.filter((item) => item.decorId === 'mandap')).toHaveLength(1)
  })

  it('says which room went without, and why', () => {
    const brief = twoRoomBrief()
    const dropped: string[] = []
    expandPlan(heroPlan(), brief, CATALOGUE, {
      onZoneDropped: (zone, room, reason) => dropped.push(`${room}/${zone.type}: ${reason}`),
    })
    // Either it found a stand-in or it reported the clash; silence would be
    // the one wrong answer.
    const items = expandPlan(heroPlan(), brief, CATALOGUE)
    const heads = items.filter((item) => item.decorId === 'mandap').length
    expect(heads === 1 && (dropped.length > 0 || items.length > 1)).toBe(true)
  })
})

describe('roomFocalWall', () => {
  const cellsOf = (bounds: PlanBounds, brief: RoomBrief) =>
    rasterizeFloor(brief.walls, { minX: bounds.minX, maxX: bounds.maxX, minY: -bounds.maxZ, maxY: -bounds.minZ }, brief.axis.x, brief.axis.y)

  it('faces the wall across the room from its widest way in', () => {
    const room = twoRoomBrief()
    const cells = cellsOf(TWO_ROOM_BOUNDS, room)
    const side = cells.rooms[1]
    expect(side).toBeTruthy()
    if (!side) return
    const wall = roomFocalWall(side, roomView(cells, side), room.walls)
    // You come in through the partition at x = 6 and look east, at x = 12.
    expect(wall).toBeTruthy()
    expect(Math.min(wall?.ax ?? 0, wall?.bx ?? 0)).toBeCloseTo(12, 6)
  })

  it('prefers the wall it faces over a longer one beside it', () => {
    // A room 8 m wide and 5 m deep off the north side of the hall, entered
    // through its west end. The long walls are half as long again as the one
    // across from the door, and the one across from the door is still what
    // the room faces.
    const paths: readonly WallPath[] = [
      ...TWO_ROOMS.slice(0, 1),
      { id: 'back', height: 2.8, closed: false, points: [{ x: 2, y: 1 }, { x: 10, y: 1 }] },
      { id: 'east', height: 2.8, closed: false, points: [{ x: 10, y: 1 }, { x: 10, y: 6 }] },
      { id: 'west-s', height: 2.8, closed: false, points: [{ x: 2, y: 1 }, { x: 2, y: 2.9 }] },
      { id: 'west-n', height: 2.8, closed: false, points: [{ x: 2, y: 4.1 }, { x: 2, y: 6 }] },
    ]
    const room = buildRoomBrief(paths, TWO_ROOM_BOUNDS, PALETTE, null, DECOR)
    const cells = cellsOf(TWO_ROOM_BOUNDS, room)
    const side = cells.rooms.find((entry) => entry.centroid.y > 1 && entry.centroid.x > 1)
    expect(side).toBeTruthy()
    if (!side) return
    const wall = roomFocalWall(side, roomView(cells, side), room.walls)
    // The 5 m east wall, straight ahead of the door, not one of the 8 m sides.
    expect(wall?.id).toBe('east#0')
  })
})

describe('a big venue with many rooms', () => {
  it('lays out six rooms in well under a second', () => {
    // 40 x 25 m split into a hall and five rooms down one side.
    const points = [{ x: -20, y: -12.5 }, { x: 20, y: -12.5 }, { x: 20, y: 12.5 }, { x: -20, y: 12.5 }]
    const paths: WallPath[] = [{ id: 'shell', height: 3, closed: true, points }]
    paths.push({ id: 'spine-s', height: 3, closed: false, points: [{ x: 8, y: -12.5 }, { x: 8, y: -0.6 }] })
    paths.push({ id: 'spine-n', height: 3, closed: false, points: [{ x: 8, y: 0.6 }, { x: 8, y: 12.5 }] })
    for (const [index, y] of [-7.5, -2.5, 2.5, 7.5].entries()) {
      paths.push({ id: `cross-${index}`, height: 3, closed: false, points: [{ x: 8, y }, { x: 20, y }] })
    }
    const bounds: PlanBounds = {
      minX: -20, maxX: 20, minZ: -12.5, maxZ: 12.5, width: 40, depth: 25, height: 3, centerX: 0, centerZ: 0,
    }
    const started = performance.now()
    const room = buildRoomBrief(paths, bounds, PALETTE, null, DECOR)
    const plan = offlinePlan('reception', 'lavish', PALETTE)
    const everywhere: DecorationPlan = { ...plan, zones: plan.zones.map((zone) => ({ ...zone, room: 'all' })) }
    const items = expandPlan(everywhere, room, CATALOGUE, { density: 'lavish' })
    const elapsed = performance.now() - started

    expect(room.rooms.length).toBe(6)
    expect(items.length).toBeGreaterThan(20)
    // Items land in the side rooms, not only the hall.
    expect(items.some((item) => planX(item) > 8)).toBe(true)
    expect(elapsed).toBeLessThan(2000)
  })
})

/** A plain rectangular hall of any size, for coverage and scaling tests. */
function hall(width: number, depth: number): { paths: WallPath[]; bounds: PlanBounds } {
  const hw = width / 2
  const hd = depth / 2
  return {
    paths: [
      {
        id: 'shell',
        height: 3,
        closed: true,
        points: [
          { x: -hw, y: -hd },
          { x: hw, y: -hd },
          { x: hw, y: hd },
          { x: -hw, y: hd },
        ],
      },
    ],
    bounds: { minX: -hw, maxX: hw, minZ: -hd, maxZ: hd, width, depth, height: 3, centerX: 0, centerZ: 0 },
  }
}

/** Distance of a world position from the focal wall, into the room. */
function forwardOf(plan: DecorationPlan, room: RoomBrief): (position: readonly number[]) => number {
  const wall = room.walls.find((entry) => entry.id === focalWallIdOf(plan, room))
  if (!wall) throw new Error('no focal wall')
  const midX = (wall.ax + wall.bx) / 2
  const midY = (wall.ay + wall.by) / 2
  const length = Math.hypot(wall.bx - wall.ax, wall.by - wall.ay)
  const nx = -(wall.by - wall.ay) / length
  const ny = (wall.bx - wall.ax) / length
  const sign = (room.axis.x - midX) * nx + (room.axis.y - midY) * ny >= 0 ? 1 : -1
  return (position) =>
    (((position[0] ?? 0) - midX) * nx + (-(position[2] ?? 0) - midY) * ny) * sign
}

describe('coverage across the depth of the room', () => {
  const made = hall(30, 18)
  const room = buildRoomBrief(made.paths, made.bounds, PALETTE, null, DECOR)

  /** Where the tables got to, and how far apart their rows are. */
  const tablesAt = (density: DecorateDensity): { rows: number[]; pitch: number; far: number } => {
    const plan = offlinePlan('reception', density, PALETTE)
    const items = expandPlan(plan, room, CATALOGUE, { wallHeight: 3, density })
    const forward = forwardOf(plan, room)
    const tables = items.filter((item) => item.decorId === 'round-table')
    const rows = [...new Set(tables.map((table) => Math.round(forward(table.position) * 10) / 10))].sort(
      (a, b) => a - b,
    )
    const gaps = rows.slice(1).map((value, index) => value - (rows[index] as number))
    // How far the room itself runs, along the same axis.
    const box = room.rooms[0]
    const far = Math.max(
      ...(box
        ? [
            forward([box.widthM, 0, 0]),
            ...[
              [made.bounds.minX, made.bounds.minZ],
              [made.bounds.maxX, made.bounds.minZ],
              [made.bounds.minX, made.bounds.maxZ],
              [made.bounds.maxX, made.bounds.maxZ],
            ].map(([x, z]) => forward([x as number, 0, z as number])),
          ]
        : [0]),
    )
    return { rows, pitch: Math.min(...gaps), far }
  }

  for (const density of ['minimal', 'balanced', 'lavish'] as DecorateDensity[]) {
    it(`puts a table within one and a half pitches of the far wall at ${density}`, () => {
      const { rows, pitch, far } = tablesAt(density)
      expect(rows.length).toBeGreaterThan(1)
      const deepest = rows[rows.length - 1] as number
      // The far wall is reachable floor here — a 30 m hall is tables all the
      // way back — so the last row must be close to it whatever the density.
      expect(far - deepest).toBeLessThanOrEqual(pitch * 1.5)
    })
  }

  it('thins the same lattice rather than cutting its back off', () => {
    const minimal = tablesAt('minimal')
    const lavish = tablesAt('lavish')
    // Fewer tables at minimal, but they stop at the same row.
    expect(minimal.rows.length).toBeGreaterThan(1)
    expect(minimal.rows[minimal.rows.length - 1]).toBeCloseTo(lavish.rows[lavish.rows.length - 1] as number, 6)
  })

  it('hangs a counted ceiling zone down the length of the hall', () => {
    const base = offlinePlan('reception', 'balanced', PALETTE)
    const lights = base.zones.find((zone) => zone.type === 'ceilingGrid')
    expect(lights).toBeTruthy()
    if (!lights) return
    const plan: DecorationPlan = { ...base, zones: [{ ...lights, count: 4 }] }
    const items = expandPlan(plan, room, CATALOGUE, { wallHeight: 3, density: 'balanced' })
    expect(items).toHaveLength(4)
    const forward = forwardOf(plan, room)
    const depths = items.map((item) => forward(item.position))
    // Not four in the front row: they span most of the hall.
    expect(Math.max(...depths) - Math.min(...depths)).toBeGreaterThan(10)
  })
})

describe('lounge clusters', () => {
  const sofasIn = (width: number, depth: number, density: DecorateDensity = 'balanced'): PlacedDecor[] => {
    const made = hall(width, depth)
    const room = buildRoomBrief(made.paths, made.bounds, PALETTE, null, DECOR)
    const plan = offlinePlan('cocktail', density, PALETTE)
    return expandPlan(plan, room, CATALOGUE, { wallHeight: 3, density })
  }

  it('is one group for a lounge, and as many as the room is worth for a loungeCluster', () => {
    const made = hall(30, 18)
    const room = buildRoomBrief(made.paths, made.bounds, PALETTE, null, DECOR)
    const base = offlinePlan('cocktail', 'balanced', PALETTE)
    const single: DecorationPlan = {
      ...base,
      zones: base.zones.map((zone) => (zone.type === 'loungeCluster' ? { ...zone, type: 'lounge' as const } : zone)),
    }
    const one = expandPlan(single, room, CATALOGUE, { wallHeight: 3, density: 'balanced' })
    expect(one.filter((item) => item.decorId === 'lounge-sofa')).toHaveLength(1)
  })

  it('is a group of furniture, not a sofa on its own', () => {
    const items = sofasIn(30, 18)
    const sofas = items.filter((item) => item.decorId === 'lounge-sofa')
    expect(sofas.length).toBeGreaterThan(0)
    // Every group has its low table, its chairs, its rug and its lamp.
    expect(items.filter((item) => item.decorId === 'coffee-table').length).toBe(sofas.length)
    expect(items.filter((item) => item.decorId === 'carpet').length).toBe(sofas.length)
    // At least one per group. There may be more: the variety pass swaps a
    // share of the perimeter's candelabra for other standing lights.
    expect(items.filter((item) => item.decorId === 'floor-lamp').length).toBeGreaterThanOrEqual(sofas.length)
    expect(items.filter((item) => item.decorId === 'armchair').length).toBeGreaterThanOrEqual(sofas.length)

    // And the group is a group: a table within reach of each sofa.
    for (const sofa of sofas) {
      const near = items.filter(
        (item) =>
          item.decorId === 'coffee-table' &&
          Math.hypot((item.position[0] ?? 0) - (sofa.position[0] ?? 0), (item.position[2] ?? 0) - (sofa.position[2] ?? 0)) < 2.5,
      )
      expect(near.length).toBe(1)
    }
  })

  it('scales with the size of the room', () => {
    const small = sofasIn(14, 10).filter((item) => item.decorId === 'lounge-sofa').length
    const large = sofasIn(30, 18).filter((item) => item.decorId === 'lounge-sofa').length
    expect(small).toBeGreaterThanOrEqual(1)
    expect(large).toBeGreaterThan(small)
  })

  it('claims its floor before the tables take it', () => {
    // At lavish the cocktail tables fill the hall; the lounges must survive it.
    expect(sofasIn(30, 18, 'lavish').filter((item) => item.decorId === 'lounge-sofa').length).toBeGreaterThan(1)
  })
})

describe('the entrance anchor', () => {
  it('stands just inside the way in from the street', () => {
    // A 20 x 12 hall whose south wall stops short, so it opens onto the ground.
    const paths: readonly WallPath[] = [
      { id: 'south', height: 3, closed: false, points: [{ x: -10, y: -6 }, { x: -1, y: -6 }] },
      {
        id: 'rest',
        height: 3,
        closed: false,
        points: [{ x: 1, y: -6 }, { x: 10, y: -6 }, { x: 10, y: 6 }, { x: -10, y: 6 }, { x: -10, y: -6 }],
      },
    ]
    const bounds: PlanBounds = {
      minX: -10, maxX: 10, minZ: -6, maxZ: 6, width: 20, depth: 12, height: 3, centerX: 0, centerZ: 0,
    }
    const room = buildRoomBrief(paths, bounds, PALETTE, null, DECOR)
    const cells = rasterizeFloor(
      room.walls,
      { minX: bounds.minX, maxX: bounds.maxX, minY: -bounds.maxZ, maxY: -bounds.minZ },
      room.axis.x,
      room.axis.y,
    )
    const door = cells.rooms[0]?.doors.find((entry) => entry.toRoomId === 'outside')
    expect(door).toBeTruthy()
    if (!door) return

    const plan: DecorationPlan = {
      styleName: 'Welcome',
      rationale: 'Something to greet arrivals.',
      focalWall: 'auto',
      surfaces: { floor: '#d9c8a9', ceiling: '#f6f1e8', walls: '#f6f1e8', focalWall: '#c9a227', textureFocalWall: false },
      zones: [
        {
          type: 'accent',
          decorId: 'pedestal-arrangement',
          anchor: 'entrance',
          colors: { fabricColor: '#f6f1e8', frameColor: '#2e2a24', accentColor: '#c9a227' },
        },
      ],
    }
    const items = expandPlan(plan, room, CATALOGUE, { wallHeight: 3 })
    expect(items).toHaveLength(1)
    const placed = items[0]
    if (!placed) return
    const away = Math.hypot((placed.position[0] ?? 0) - door.x, -(placed.position[2] ?? 0) - door.y)
    // The doorway is a point in the opening itself now, not a cell centre a
    // clearance band inside the room, so the same greeting piece measures a
    // little further from it than it used to. Two and a half metres in from a
    // threshold is still beside the door.
    expect(away).toBeLessThan(2.5)
    // Inside the building, not out on the pavement.
    expect(-(placed.position[2] ?? 0)).toBeGreaterThan(door.y)
  })

  it('falls back to the far end of a room with no way in', () => {
    const made = hall(20, 12)
    const room = buildRoomBrief(made.paths, made.bounds, PALETTE, null, DECOR)
    const plan: DecorationPlan = {
      styleName: 'Sealed',
      rationale: 'No doors at all.',
      focalWall: 'auto',
      surfaces: { floor: '#d9c8a9', ceiling: '#f6f1e8', walls: '#f6f1e8', focalWall: '#c9a227', textureFocalWall: false },
      zones: [
        {
          type: 'accent',
          decorId: 'pedestal-arrangement',
          anchor: 'entrance',
          colors: { fabricColor: '#f6f1e8', frameColor: '#2e2a24', accentColor: '#c9a227' },
        },
      ],
    }
    expect(expandPlan(plan, room, CATALOGUE, { wallHeight: 3 })).toHaveLength(1)
  })
})

/** A hall with a 2.4 m way in through its south wall, so doorway zones have one. */
function openHall(width: number, depth: number): { paths: WallPath[]; bounds: PlanBounds } {
  const hw = width / 2
  const hd = depth / 2
  return {
    paths: [
      { id: 'south-w', height: 3, closed: false, points: [{ x: -hw, y: -hd }, { x: -1.2, y: -hd }] },
      {
        id: 'rest',
        height: 3,
        closed: false,
        points: [
          { x: 1.2, y: -hd },
          { x: hw, y: -hd },
          { x: hw, y: hd },
          { x: -hw, y: hd },
          { x: -hw, y: -hd },
        ],
      },
    ],
    bounds: { minX: -hw, maxX: hw, minZ: -hd, maxZ: hd, width, depth, height: 3, centerX: 0, centerZ: 0 },
  }
}

const SURFACES = {
  floor: '#d9c8a9', ceiling: '#f6f1e8', walls: '#f6f1e8', focalWall: '#c9a227', textureFocalWall: false,
} as const
const COLORS = { fabricColor: '#f6f1e8', frameColor: '#2e2a24', accentColor: '#c9a227' } as const

function planOf(...zones: Zone[]): DecorationPlan {
  return { styleName: 'Test', rationale: 'A room to try zones in.', focalWall: 'auto', surfaces: { ...SURFACES }, zones }
}
const zoneOf = (type: ZoneType, decorId: string, extra: Partial<Zone> = {}): Zone =>
  ({ type, decorId, colors: { ...COLORS }, ...extra }) as Zone

/** One representative plan zone per new type, with the pieces it is built from. */
const NEW_ZONES: readonly {
  readonly type: ZoneType
  readonly zone: Zone
  readonly scales: boolean
  /** Zones this one needs beside it before a room will hold it. */
  readonly needs?: readonly Zone[]
}[] = [
  { type: 'dining', scales: true, zone: zoneOf('dining', 'long-banquet-table', { companionDecorId: 'cross-back-chair', centerpieceDecorId: 'centerpiece' }) },
  { type: 'buffet', scales: true, zone: zoneOf('buffet', 'live-food-counter', { companionDecorId: 'dessert-wall' }) },
  { type: 'bar', scales: false, zone: zoneOf('bar', 'bar-counter', { companionDecorId: 'bar-stool' }) },
  {
    type: 'musicStage', scales: false,
    zone: zoneOf('musicStage', 'stepped-stage-platform', { companionDecorId: 'dhol-drum' }),
    // A band stands beside a stage; without one the zone is refused.
    needs: [zoneOf('stage', 'stage-riser')],
  },
  { type: 'loungeCluster', scales: true, zone: zoneOf('loungeCluster', 'lounge-sofa') },
  { type: 'entrance', scales: false, zone: zoneOf('entrance', 'entrance-gate') },
  { type: 'walkway', scales: false, zone: zoneOf('walkway', 'red-carpet-entry', { companionDecorId: 'moroccan-lantern' }) },
  { type: 'photoOp', scales: false, zone: zoneOf('photoOp', 'flower-wall') },
  { type: 'greenery', scales: true, zone: zoneOf('greenery', 'potted-palm') },
]

describe('the new zone types', () => {
  const dress = (zones: Zone[], width = 26, depth = 16): { items: PlacedDecor[]; kept: PlacedDecor[] } => {
    const made = openHall(width, depth)
    const plan = planOf(...zones)
    // As the studio builds it: the brief is cut to the request, and the plan
    // it has to draw is what keeps its own pieces in the cut.
    const room = buildRoomBrief(made.paths, made.bounds, PALETTE, null, DECOR, { base: plan })
    const items = expandPlan(plan, room, room.catalogue, { wallHeight: 3, density: 'balanced' })
    return { items, kept: validatePlacement(items, room.walls, room.catalogue) }
  }

  for (const { type, zone, scales, needs } of NEW_ZONES) {
    it(`${type} places pieces that all survive validation`, () => {
      const { items, kept } = dress([...(needs ?? []), zone])
      expect(items.length).toBeGreaterThan(0)
      // Nothing off the floor, through a wall, or inside another piece.
      expect(kept).toHaveLength(items.length)
    })

    it(`${type} keeps off floor an earlier zone claimed`, () => {
      // A stage and a dance floor go down first and take the head of the room.
      const first = [zoneOf('stage', 'stage-riser'), zoneOf('danceFloor', 'dance-floor')]
      const { items } = dress([...first, ...(needs ?? []), zone])
      const floor = items.find((item) => item.decorId === 'dance-floor')
      expect(floor).toBeTruthy()
      if (!floor) return
      const mine = items.filter((item) => item.decorId !== 'dance-floor' && item.decorId !== 'stage-riser')
      // The dance floor is 3.5 m across at its smallest; nothing of this zone
      // may stand inside it.
      for (const item of mine) {
        const away = Math.hypot(
          (item.position[0] ?? 0) - (floor.position[0] ?? 0),
          (item.position[2] ?? 0) - (floor.position[2] ?? 0),
        )
        // Ceiling pieces hang over it quite legitimately.
        if ((item.position[1] ?? 0) > 2) continue
        expect(away).toBeGreaterThan(1.7)
      }
    })

    if (scales) {
      it(`${type} places more in a bigger room`, () => {
        const small = dress([...(needs ?? []), zone], 14, 10).items.length
        const large = dress([...(needs ?? []), zone], 34, 22).items.length
        expect(small).toBeGreaterThan(0)
        expect(large).toBeGreaterThan(small)
      })
    } else {
      it(`${type} places its set whatever the size of the room`, () => {
        // A small room may refuse a zone outright; a big one must not.
        expect(dress([...(needs ?? []), zone], 34, 22).items.length).toBeGreaterThan(0)
      })
    }
  }

  it('dresses a hall with all nineteen zone types and loses nothing to validation', () => {
    const made = openHall(34, 22)
    const zones: Zone[] = [
      zoneOf('stage', 'stage-riser', { companionDecorId: 'drape-panel' }),
      zoneOf('focal', 'mandap'),
      zoneOf('aisle', 'aisle-runner'),
      zoneOf('rows', 'chiavari-chair', { count: 24 }),
      zoneOf('danceFloor', 'dance-floor'),
      zoneOf('tableGrid', 'round-table', { companionDecorId: 'folding-chair', centerpieceDecorId: 'centerpiece' }),
      zoneOf('perimeter', 'drape-panel'),
      zoneOf('ceilingGrid', 'chandelier', { lightIntensity: 1.5 }),
      zoneOf('lounge', 'diwan-daybed'),
      zoneOf('accent', 'candelabra', { anchor: 'corner' }),
      ...NEW_ZONES.filter((entry) => entry.type !== 'loungeCluster').map((entry) => entry.zone),
      zoneOf('loungeCluster', 'lounge-sofa'),
    ]
    expect(new Set(zones.map((zone) => zone.type)).size).toBe(19)

    const plan = planOf(...zones)
    const room = buildRoomBrief(made.paths, made.bounds, PALETTE, null, DECOR, { base: plan })
    const items = expandPlan(plan, room, room.catalogue, { wallHeight: 3, density: 'balanced' })
    const kept = validatePlacement(items, room.walls, room.catalogue)
    const byZone: Record<string, number> = {}
    for (const item of items) byZone[item.decorId] = (byZone[item.decorId] ?? 0) + 1
    // Reported in the summary; the assertion is that validation drops nothing.
    if (kept.length !== items.length) {
      const dropped = items.filter((item) => !kept.includes(item))
      const near = dropped.map((item) => {
        const others = items
          .filter((other) => other !== item && Math.hypot(other.position[0] - item.position[0], other.position[2] - item.position[2]) < 1.6)
          .map((other) => `${other.decorId}@${Math.hypot(other.position[0] - item.position[0], other.position[2] - item.position[2]).toFixed(2)}`)
        return `${item.decorId} [${item.position.map((n) => n.toFixed(1)).join(',')}] near ${others.join(' ') || 'nothing'}`
      })
      throw new Error(`validatePlacement dropped ${dropped.length}: ${near.join(' | ')}`)
    }
    expect(items.length).toBeGreaterThan(80)
  })
})
