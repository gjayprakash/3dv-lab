import type { DecorationPlan, RoomBrief } from '@venue/shared'
import type { PlacedDecor } from '../../types/venue'
import { MIN_ROOM_AREA_M2, cellCentre, rasterizeFloor } from './floor'
import type { FloorCells, RoomCells } from './floor'
import { validatePlacement } from './validate'

/**
 * Marking a dressed venue before anyone looks at it.
 *
 * Every earlier failure in this feature was invisible to the test suite: the
 * plans expanded, validation kept what was placed, every assertion passed,
 * and the room was a stage in a cupboard with drapes on the stubs. Nothing
 * asked the one question that mattered — does this look like a venue.
 *
 * So this does, deterministically and with no model: it measures what a
 * person would notice. Whether every room got something. Whether the main
 * room has a hero and, at a seated layout, somewhere to sit. Whether pieces
 * are inside each other or inside a wall. How much of the floor is near
 * anything. How many different things were used. Whether the angles agree.
 * Whether anything is floating.
 *
 * It returns findings rather than a verdict, and a score out of a hundred so
 * a fixture can hold a threshold in a test. A low score is a bug report: read
 * the findings, not the number.
 */

export type Severity = 'error' | 'warning' | 'note'

export interface Finding {
  readonly check: string
  readonly severity: Severity
  readonly room: string | null
  readonly detail: string
}

export interface Critique {
  /** 0 to 100. Errors cost more than warnings, warnings more than notes. */
  readonly score: number
  readonly findings: readonly Finding[]
  readonly perRoom: readonly {
    readonly id: string
    readonly pieces: number
    readonly distinctIds: number
    /** Share of this room's floor within `NEAR_M` of a piece. */
    readonly coverage: number
  }[]
}

/** Floor this far from a piece counts as dressed. */
const NEAR_M = 4
/** A room of this many pieces wants more than `MIN_DISTINCT` different ones. */
const BUSY_PIECES = 12
const MIN_DISTINCT = 4
/** Below this share of the floor near a piece, a room reads as bare. */
const MIN_COVERAGE = 0.5
/** Below this share of pieces on a wall direction, a room reads as scattered. */
const MIN_ALIGNED = 0.7
/** How far off a dominant direction a piece may be and still count as aligned. */
const ALIGN_TOLERANCE = (8 * Math.PI) / 180

const COST: Readonly<Record<Severity, number>> = { error: 12, warning: 5, note: 1 }

/** Plan-space position of a placed piece; world z is plan -y. */
const planXY = (item: PlacedDecor): { x: number; y: number } => ({ x: item.position[0], y: -item.position[2] })

/** The room a piece stands in, by mask rather than by bounds. */
function roomOf(cells: FloorCells, item: PlacedDecor): RoomCells | null {
  const { x, y } = planXY(item)
  const i = Math.floor((x - cells.minX) / cells.size)
  const j = Math.floor((y - cells.minY) / cells.size)
  if (i < 0 || j < 0 || i >= cells.cols || j >= cells.rows) return null
  const index = j * cells.cols + i
  for (const room of cells.rooms) if (room.mask[index] === 1) return room
  return null
}

/** The wall directions this plan's runs agree on, folded to a quarter turn. */
function dominantDirections(brief: RoomBrief): number[] {
  const quarter = Math.PI / 2
  const weight = new Map<number, number>()
  for (const wall of brief.walls) {
    const span = Math.hypot(wall.bx - wall.ax, wall.by - wall.ay)
    if (span < 1) continue
    const angle = Math.atan2(wall.by - wall.ay, wall.bx - wall.ax)
    const key = Math.round(((((angle % quarter) + quarter) % quarter) * 180) / Math.PI)
    weight.set(key, (weight.get(key) ?? 0) + span)
  }
  return [...weight]
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .slice(0, 2)
    .map(([degrees]) => (degrees * Math.PI) / 180)
}

/** Is this yaw on one of the room's directions, to within a few degrees? */
function aligned(yaw: number, directions: readonly number[]): boolean {
  const quarter = Math.PI / 2
  for (const base of directions) {
    for (let turn = 0; turn < 4; turn++) {
      const candidate = base + turn * quarter
      if (Math.abs(Math.atan2(Math.sin(yaw - candidate), Math.cos(yaw - candidate))) <= ALIGN_TOLERANCE) return true
    }
  }
  return false
}

export interface CritiqueOptions {
  /** A layout that seats guests wants tables and chairs, not only a stage. */
  readonly seated?: boolean
  readonly wallHeight?: number
}

export function critique(
  plan: DecorationPlan,
  brief: RoomBrief,
  items: readonly PlacedDecor[],
  options: CritiqueOptions = {},
): Critique {
  const findings: Finding[] = []
  const say = (check: string, severity: Severity, room: string | null, detail: string): void => {
    findings.push({ check, severity, room, detail })
  }

  const cells = rasterizeFloor(
    brief.walls,
    { minX: brief.bounds.minX, maxX: brief.bounds.maxX, minY: -brief.bounds.maxZ, maxY: -brief.bounds.minZ },
    brief.axis.x,
    brief.axis.y,
  )
  const byId = new Map(brief.catalogue.map((entry) => [entry.id, entry]))
  const ceiling = options.wallHeight ?? 2.8
  const inRoom = new Map<string, PlacedDecor[]>()
  for (const item of items) {
    const room = roomOf(cells, item)
    const key = room?.id ?? 'wall'
    const held = inRoom.get(key)
    if (held) held.push(item)
    else inRoom.set(key, [item])
  }

  // ---- every room worth dressing got something ----------------------------
  for (const room of cells.rooms) {
    if (room.areaM2 < MIN_ROOM_AREA_M2) continue
    const here = inRoom.get(room.id) ?? []
    if (here.length === 0) say('room-dressed', 'error', room.id, `${room.areaM2.toFixed(0)} m² and nothing in it`)
  }

  // ---- the main room has a hero, and somewhere to sit ---------------------
  const main = cells.rooms[0]
  const mainZones = plan.zones.filter((zone) => (zone.room ?? '') === '' || zone.room === 'main')
  if (main && main.areaM2 >= MIN_ROOM_AREA_M2) {
    const heroes = new Set(['stage', 'focal'])
    if (!mainZones.some((zone) => heroes.has(zone.type))) {
      say('main-hero', 'warning', main.id, 'the main room has neither a stage nor a focal piece')
    }
  }

  // ---- a seated layout seats people, somewhere in the venue ---------------
  // Not necessarily in the main room: a ceremony-reception seats its dinner
  // in the room off the hall, and that is the point of having the room.
  if (options.seated === true) {
    const tables = items.filter((item) => byId.get(item.decorId)?.category === 'tables')
    const seats = items.filter((item) => byId.get(item.decorId)?.category === 'seating')
    if (tables.length === 0) say('seating', 'error', null, 'a seated layout with no tables anywhere')
    if (seats.length === 0) say('seating', 'error', null, 'a seated layout with nothing to sit on')
  }

  // ---- nothing inside anything else, or inside a wall ---------------------
  // Asked of the validator rather than measured again here: it already tests
  // rotated footprints against each other and against the walls, exactly,
  // and a second cruder test would only disagree with it. Anything it would
  // reject is something that should not have been rendered.
  const survives = new Set(validatePlacement(items, brief.walls, brief.catalogue))
  const rejected = items.filter((item) => !survives.has(item))
  if (rejected.length > 0) {
    const worst = [...new Set(rejected.map((item) => item.decorId))].slice(0, 4).join(', ')
    say('overlap', 'error', null, `${rejected.length} pieces meet a wall or each other (${worst})`)
  }

  // ---- coverage and variety, per room -------------------------------------
  const directions = dominantDirections(brief)
  const perRoom = cells.rooms.map((room) => {
    const here = inRoom.get(room.id) ?? []
    let near = 0
    let total = 0
    for (let index = 0; index < room.mask.length; index++) {
      if (room.mask[index] !== 1) continue
      total += 1
      const centre = cellCentre(cells, index)
      if (here.some((item) => Math.hypot(centre.x - item.position[0], centre.y + item.position[2]) <= NEAR_M)) near += 1
    }
    const distinctIds = new Set(here.map((item) => item.decorId)).size
    const coverage = total > 0 ? near / total : 1
    if (room.areaM2 >= MIN_ROOM_AREA_M2 && here.length > 0 && coverage < MIN_COVERAGE) {
      say('coverage', 'warning', room.id, `only ${Math.round(coverage * 100)}% of the floor is near a piece`)
    }
    if (here.length >= BUSY_PIECES && distinctIds < MIN_DISTINCT) {
      say('variety', 'warning', room.id, `${here.length} pieces but only ${distinctIds} different ones`)
    }
    return { id: room.id, pieces: here.length, distinctIds, coverage }
  })

  // ---- angles agree with the walls ----------------------------------------
  if (items.length > 0 && directions.length > 0) {
    const square = items.filter((item) => aligned(item.rotationY, directions)).length
    const share = square / items.length
    if (share < MIN_ALIGNED) {
      say('alignment', 'warning', null, `${Math.round(share * 100)}% of pieces are on a wall direction`)
    }
  }

  // ---- nothing floating ----------------------------------------------------
  for (const item of items) {
    const entry = byId.get(item.decorId)
    if (!entry) continue
    const y = item.position[1] ?? 0
    if (entry.mount === 'ceiling' && y > ceiling) {
      say('floating', 'error', null, `${item.decorId} hangs at ${y.toFixed(2)} m, above a ${ceiling} m ceiling`)
    }
    // A floor piece sits on the floor, or on something — a riser, a table.
    if (entry.mount === 'floor' && (y < -0.01 || y > 1.3)) {
      say('floating', 'error', null, `${item.decorId} stands at ${y.toFixed(2)} m`)
    }
  }

  const penalty = findings.reduce((sum, finding) => sum + COST[finding.severity], 0)
  return { score: Math.max(0, 100 - penalty), findings, perRoom }
}
