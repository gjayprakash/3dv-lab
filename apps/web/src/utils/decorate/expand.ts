import type {
  BriefWall,
  DecorCatalogueEntry,
  DecorateDensity,
  DecorationPlan,
  RoomBrief,
  Zone,
  ZoneAnchor,
  ZoneType,
} from '@venue/shared'
import { DENSITY_CAPS, DENSITY_FILL } from '@venue/shared'
import type { Vector3Tuple } from '../../types'
import type { PlacedDecor } from '../../types/venue'
import { nearestHit } from '../spawn'
import { blockDisc, blockFrameRect, cellCentre, discIsFree, isMain, rasterizeFloor, roomView } from './floor'
import type { Doorway, FloorCells, PlanBox, RoomCells } from './floor'

/**
 * Turns a plan of zones into placed decor.
 *
 * This is the geometry half of "the model decides taste, deterministic code
 * decides geometry". Every zone type has one expander, each a pure function of
 * the plan and the brief: same input, same room, same result. Nothing here
 * checks collisions — `validatePlacement` does that once, afterwards, in zone
 * order — and nothing here touches THREE, so it runs in Node under vitest.
 *
 * Where things may go is the floor raster from `floor.ts`: the cells you can
 * reach from the spawn without crossing a wall, less what earlier zones have
 * claimed. How many things go there is the room's decision, not the model's —
 * a zone with no count fills its share of the free floor for the requested
 * density. That is what makes a lavish plan lavish in a big hall and still
 * sane in a small one, and it is why the model needs no coordinates.
 *
 * Geometry is done in plan space (metres, Y-up) and converted to world at the
 * very end: plan `(x, y)` is world `(x, 0, -y)`. Two facings matter. A chair's
 * front is its local +Z, so `faceToward` turns a plan direction into the yaw
 * that points a chair along it. Arches, runners and tables are laid *along* a
 * direction instead, a quarter turn different; see `alongWall`.
 */

interface Vec2 {
  readonly x: number
  readonly y: number
}

/**
 * The frame every zone is placed in.
 *
 * The focal wall's midpoint is the origin, `forward` points into the room and
 * `across` runs along the wall. Everything from the stage to the last table is
 * "so far forward, so far across".
 */
interface Frame {
  readonly focalWall: BriefWall
  readonly origin: Vec2
  readonly forward: Vec2
  readonly across: Vec2
  /** Clear distance from the focal wall to the wall opposite. */
  readonly depth: number
  /** Extents of the main room in this frame. */
  readonly forwardMin: number
  readonly forwardMax: number
  readonly acrossMin: number
  readonly acrossMax: number
}

/** Everything shared across zones, settled before any of them expand. */
interface Layout {
  readonly frame: Frame
  /** The room's own floor: its mask stands in for `main`, so every expander reads it. */
  readonly cells: FloorCells
  /** A point inside this room, for telling which side of a wall the room is on. */
  readonly inside: Vec2
  /** The ways in and out, widest first. */
  readonly doors: readonly Doorway[]
  /** Cells earlier zones have claimed; tables and the lounge keep off them. */
  readonly blocked: Uint8Array
  readonly fill: number
  readonly cap: number
  readonly wallHeight: number
  readonly focalHalfWidth: number
  /** Forward distance where the stage apron ends, when there is a stage. */
  readonly stageEnd: number | null
  /** Forward distance where the chair rows end, when there are rows. */
  readonly rowsEnd: number | null
  readonly danceFloor: { readonly centre: Vec2; readonly size: number } | null
  /** Middles of the lounge groups, claimed in the pre-pass before tables take the floor. */
  readonly lounges: readonly Vec2[]
  /** Which zone those pockets were measured for; any other lounge zone places nothing. */
  readonly loungeZone: Zone | null
  /**
   * The group those pockets were sized for — which may be smaller than the one
   * the plan asked for; see `narrower`. Carried rather than recomputed so the
   * floor that was claimed and the furniture that stands on it agree.
   */
  readonly loungeFit: LoungeKit | null
}

/** Mutable bookkeeping for one expansion: names and alternating anchors. */
interface Session {
  readonly counts: Map<string, number>
  accentSide: number
  cornerIndex: number
  /**
   * The directions this room's walls run in, as yaws. Every piece that is not
   * deliberately radial is turned to the nearest of them, so a plan reads as
   * laid out rather than scattered.
   */
  grammar: readonly number[]
}

/** How far a piece may be turned to meet the room's grammar. */
const SNAP_TOLERANCE = (25 * Math.PI) / 180

/**
 * The directions a room's walls run in.
 *
 * Wall runs histogrammed by angle and weighted by length, folded into a
 * quarter turn — most rooms have two dominant directions ninety degrees
 * apart, and a room at 37 degrees to the world has them at 37 and 127. The
 * longest run wins where a plan is not quite square.
 */
function wallGrammar(slots: readonly WallSlot[]): number[] {
  const quarter = Math.PI / 2
  const buckets = new Map<number, number>()
  for (const slot of slots) {
    // Folded into [0, 90): a wall and the same wall backwards are one direction.
    const angle = ((Math.atan2(slot.along.y, slot.along.x) % quarter) + quarter) % quarter
    const key = Math.round(angle / GRAMMAR_STEP)
    buckets.set(key, (buckets.get(key) ?? 0) + slot.length)
  }
  return [...buckets]
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .slice(0, 2)
    .map(([key]) => key * GRAMMAR_STEP)
}

/** Buckets a degree wide; finer than a plan is ever drawn. */
const GRAMMAR_STEP = Math.PI / 180

/** The nearest yaw the room's walls would agree with, or the one given. */
function snapYaw(yaw: number, grammar: readonly number[]): number {
  if (grammar.length === 0) return yaw
  const quarter = Math.PI / 2
  let best = yaw
  let nearest = SNAP_TOLERANCE
  for (const base of grammar) {
    for (let turn = 0; turn < 4; turn++) {
      const candidate = base + turn * quarter
      // Shortest way round, either direction.
      const away = Math.abs(Math.atan2(Math.sin(yaw - candidate), Math.cos(yaw - candidate)))
      if (away < nearest) {
        nearest = away
        best = yaw - Math.atan2(Math.sin(yaw - candidate), Math.cos(yaw - candidate))
      }
    }
  }
  return best
}

/**
 * Two points, mirrored about a room's centre line.
 *
 * A wedding reads as formal: florals either side of the stage, lanterns down
 * both sides of the walk in, gates either side of a door. A pair placed as a
 * pair cannot drift apart the way two single items alternating on a counter
 * can.
 */
function mirroredPair(frame: Frame, forward: number, across: number): readonly [Vec2, Vec2] {
  return [at(frame, forward, across), at(frame, forward, -across)]
}

export interface ExpandOptions {
  /** Metres; ceiling pieces hang 0.2 m below it. Defaults to the parser's 2.8. */
  readonly wallHeight?: number
  /** Drives how much of the free floor an uncounted zone fills. */
  readonly density?: DecorateDensity
  /**
   * Called for every zone a room could not hold. A plan whose zones are
   * mostly dropped is a plan whose rooms were typed wrongly, and that is
   * worth seeing rather than inferring from an empty room.
   */
  readonly onZoneDropped?: (zone: Zone, room: string, reason: string) => void
}

/**
 * Picks `wanted` of the lattice points, spread over the depth of the room.
 *
 * Taking the first `wanted` in head-first order is what left the back of every
 * hall bare: a fill of 0.6 deleted the furthest 40% of the lattice outright,
 * so a balanced room was two thirds of a room and a third of nothing. The same
 * number of pieces, quota'd row by row, covers the whole floor instead.
 *
 * Rows rather than a stride through the list, because the lattice is ragged —
 * the dance floor, the stage and the walls cull it unevenly — and every n-th
 * point of a ragged list bunches wherever the list happens to be dense, while
 * a quota per row cannot. Every row keeps at least one piece before any row
 * gets a second, which is what puts a table at the far wall at every density;
 * when there is not even one per row, the rows kept are spread across the
 * depth, ends included. Within a row the head-first order is untouched, so a
 * half-full room still reads as anchored on the head of the room.
 */
function spreadOverDepth<T extends { readonly forward: number }>(candidates: readonly T[], wanted: number): T[] {
  if (wanted >= candidates.length) return [...candidates]
  if (wanted <= 0) return []

  const rows: T[][] = []
  for (const candidate of candidates) {
    const last = rows[rows.length - 1]
    if (last && Math.abs((last[0] as T).forward - candidate.forward) < 1e-6) last.push(candidate)
    else rows.push([candidate])
  }

  if (wanted < rows.length) {
    // One from each of `wanted` rows, evenly spaced from the first to the last.
    const step = wanted === 1 ? 0 : (rows.length - 1) / (wanted - 1)
    const out: T[] = []
    for (let index = 0; index < wanted; index++) {
      const row = rows[wanted === 1 ? rows.length - 1 : Math.round(index * step)]
      const first = row?.[0]
      if (first) out.push(first)
    }
    return out
  }

  // One each, then the rest by largest remainder on what the rows have spare.
  const spare = rows.map((row) => row.length - 1)
  const total = spare.reduce((sum, value) => sum + value, 0)
  const left = wanted - rows.length
  const exact = spare.map((value) => (total > 0 ? (value * left) / total : 0))
  const quota = exact.map((value) => Math.floor(value))
  const order = quota
    .map((_, index) => index)
    .sort((a, b) => (exact[b] as number) - (quota[b] as number) - ((exact[a] as number) - (quota[a] as number)) || a - b)
  let remaining = left - quota.reduce((sum, value) => sum + value, 0)
  for (const index of order) {
    if (remaining <= 0) break
    if ((quota[index] as number) >= (spare[index] as number)) continue
    quota[index] = (quota[index] as number) + 1
    remaining -= 1
  }
  return rows.flatMap((row, index) => row.slice(0, 1 + (quota[index] as number)))
}

/** Where a floor focal item stands, forward of the focal wall's midpoint. */
const FOCAL_OFFSET = 0.6
/** Gap either side of the aisle centre line. */
const AISLE_HALF = 0.8
/** Forward distance from the head of the room to the first row of chairs. */
const FIRST_ROW = 2.5
const ROW_GAP = 1.0
const MAX_PER_ROW = 8
/** Air between the chair rings of neighbouring tables — room to pass. */
const TABLE_CLEARANCE = 0.4
/** Chairs stand this far off a table's edge. */
const CHAIR_GAP = 0.5
/** Distance items keep from a wall along the perimeter. */
const PERIMETER_INSET = 0.35
const WALL_MOUNT_INSET = 0.12
const DEFAULT_WALL_HEIGHT = 2.8
/** Height of the drape primitive's rod; panels are scaled so it sits under the ceiling. */
const DRAPE_HEIGHT = 3.15
/** The aisle runner's authored length, so `scale` stretches it to fit. */
const RUNNER_LENGTH = 10
/** Eight ways to look out from a cell, for finding the nearest wall. */
const TOWARD: readonly (readonly [number, number])[] = (() => {
  const step = Math.SQRT1_2
  return [[1, 0], [-1, 0], [0, 1], [0, -1], [step, step], [step, -step], [-step, step], [-step, -step]]
})()

/** Clear floor between two runs of dining tables — room to pull a chair out and pass. */
const DINING_AISLE = 1.2
/** End-to-end gap between two tables in the same run. */
const DINING_GAP = 0.3
/**
 * How far a piece standing against a wall keeps its back from the wall's own
 * line. Walls are drawn with thickness and the collision test adds a margin
 * to every edge, so a counter pushed flush to the line is a counter inside
 * the wall.
 */
const WALL_BACK_GAP = 0.2
/** Gap between neighbouring buffet counters. */
const BUFFET_GAP = 0.15
/** Floor kept clear in front of a buffet for the queue. */
const BUFFET_SERVICE = 2
/** Floor kept clear in front of a bar, past the stools. */
const BAR_SERVICE = 2.2
/** Clearance between the focal piece and the band's riser. */
const MUSIC_STAGE_GAP = 1
/** Floor kept clear inside a doorway, so the way in stays a way in. */
const ENTRANCE_CLEAR = 2.2
/** Floor kept clear in front of a backdrop, to stand back and shoot from. */
const PHOTO_CLEAR = 2.5
/** Pitch of the posts down either side of a walkway. */
const WALKWAY_PITCH = 2.5
/** How far from a corner an accent will look for free floor before giving up. */
const CORNER_SEARCH = 4
/** How far off a wall a floor piece has to stand before the raster calls it floor. */
const WALL_STANDOFF = 0.6
/** Pitch of planters along a wall, before the wobble. */
const GREENERY_PITCH = 3

/** A seat this wide is a sofa, not a chair. */
const SOFA_WIDTH = 1.6
/** A table lower than this is one you set a drink on, not one you dine at. */
const LOW_TABLE_HEIGHT = 0.5
/** A table taller than this is one you stand at. */
const SEATED_TABLE_HEIGHT = 0.9
/**
 * Room a lounge group is worth, in square metres of floor.
 *
 * Measured against the room, not against the floor left over when the zone
 * runs. Unclaimed floor inverts with density — the lounge expands after the
 * tables have eaten the room, so a minimal plan left more space and got ten
 * groups where a lavish one got two — and ten conversation pits in one hall
 * reads as a showroom however much floor is free.
 */
const M2_PER_LOUNGE = 60
/** However big the room, past this it is a furniture showroom. */
const MAX_LOUNGES = 5
/** How far a lounge looks for a wall to put its back to. */
const LOUNGE_BACK_LOOK = 3
/**
 * Each armchair sits this far off the sofa's axis, so the two of them are
 * 110 degrees round from the sofa: open to the room, still a conversation.
 */
const LOUNGE_CHAIR_TURN = (70 * Math.PI) / 180

/** Riser top height, where things on the stage stand. */
const STAGE_HEIGHT = 0.5
/** Clear floor kept in front of the stage. */
const STAGE_APRON = 1.6
/** Uplights are wall washes; more than one per this many metres is a runway. */
const METRES_PER_UPLIGHT = 5
/** Floor area one chandelier lights well, in square metres. */
const M2_PER_CHANDELIER = 28
/**
 * Most of one lit piece a ceiling takes. Sixteen flattened every big hall to
 * the same ceiling whatever the density asked for — a 540 m² room wanted more
 * than that at each of the three, so all three came out alike.
 */
const MAX_CHANDELIERS = 24

// ------------------------------------------------------------------ vectors --

const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y })
const scale = (a: Vec2, k: number): Vec2 => ({ x: a.x * k, y: a.y * k })
const dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.y * b.y
const perp = (a: Vec2): Vec2 => ({ x: -a.y, y: a.x })
const rotate = (a: Vec2, angle: number): Vec2 => {
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  return { x: a.x * cos - a.y * sin, y: a.x * sin + a.y * cos }
}
const length = (a: Vec2): number => Math.hypot(a.x, a.y)
const unit = (a: Vec2): Vec2 => {
  const l = length(a)
  return l < 1e-9 ? { x: 1, y: 0 } : { x: a.x / l, y: a.y / l }
}
const clamp = (value: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, value))

/** Yaw that points a chair's front (local +Z) along a plan direction. */
function faceToward(direction: Vec2): number {
  return Math.atan2(direction.x, -direction.y)
}

/** Yaw that lays an item's width (local X) along a plan direction. */
function alongWall(direction: Vec2): number {
  return Math.atan2(direction.y, direction.x)
}

/** Plan point to world position at a height. */
function toWorld(point: Vec2, y = 0): Vector3Tuple {
  return [point.x, y, -point.y]
}

// -------------------------------------------------------------------- frame --

/** The plan's open axis as a direction, from the yaw `spawn.ts` produced. */
function axisDirection(brief: RoomBrief): Vec2 {
  return { x: -Math.sin(brief.axis.yaw), y: Math.cos(brief.axis.yaw) }
}

/**
 * The wall the room faces.
 *
 * A named wall from the plan wins; otherwise the wall the open axis runs into,
 * which is the far end of the longest clear line through the room — where a
 * stage would go if a stylist walked in and looked around.
 */
function resolveFocalWall(plan: DecorationPlan, brief: RoomBrief): BriefWall | null {
  const named = brief.walls.find((wall) => wall.id === plan.focalWall)
  if (named) return named
  if (brief.walls.length === 0) return null

  const origin = { x: brief.axis.x, y: brief.axis.y }
  const direction = axisDirection(brief)
  let best: BriefWall | null = null
  let nearest = Infinity
  for (const wall of brief.walls) {
    const hit = nearestHit(origin.x, origin.y, direction.x, direction.y, [wall])
    if (hit < nearest) {
      nearest = hit
      best = wall
    }
  }
  return best ?? brief.walls[0] ?? null
}

function buildFrame(plan: DecorationPlan, brief: RoomBrief, room: RoomCells, cells: FloorCells): Frame | null {
  const named = resolveFocalWall(plan, brief)
  // The named wall has to be one this room actually stands against. A focal
  // wall is a merged run of collinear segments, and on a plan of many rooms
  // that run can belong to another room entirely — the hall framed itself off
  // a wall it does not touch and built its stage and its mandap in the room
  // next door, twelve metres away. When the name does not fit the room, the
  // room's own shape answers instead.
  const wall =
    named && adjacentStretch(named, cells).length >= MIN_WALL_FRONTAGE
      ? clipToFrontage(named, cells)
      : roomHeadFrontage(room, cells, brief.walls)
  if (!wall) return null
  return frameFrom(wall, { x: brief.axis.x, y: brief.axis.y }, cells.mainBounds, brief.walls, brief.axis.length)
}

/**
 * The frame a room is laid out in, given the wall it faces.
 *
 * `toward` is any point inside the room: it only picks which of the focal
 * wall's two normals points inwards. `box` bounds the lattice, and
 * `fallbackDepth` stands in when the forward ray leaves the building without
 * hitting anything.
 */
function frameFrom(
  wall: BriefWall,
  toward: Vec2,
  box: PlanBox | null,
  walls: readonly BriefWall[],
  fallbackDepth: number,
): Frame {
  const a = { x: wall.ax, y: wall.ay }
  const b = { x: wall.bx, y: wall.by }
  const origin = scale(add(a, b), 0.5)
  const across = unit({ x: b.x - a.x, y: b.y - a.y })
  // Of the two normals, the one that points toward the open axis is "into the room".
  const candidate = perp(across)
  const toAxis = { x: toward.x - origin.x, y: toward.y - origin.y }
  const forward = dot(candidate, toAxis) >= 0 ? candidate : scale(candidate, -1)

  // Cast from just inside the wall so the wall itself is not the first hit.
  const start = add(origin, scale(forward, 0.05))
  const hit = nearestHit(start.x, start.y, forward.x, forward.y, walls)
  const depth = Number.isFinite(hit) ? hit : fallbackDepth

  // Project the room's corners into the frame for the lattice bounds.
  let forwardMin = Infinity
  let forwardMax = -Infinity
  let acrossMin = Infinity
  let acrossMax = -Infinity
  const corners: Vec2[] = box
    ? [
        { x: box.minX, y: box.minY },
        { x: box.maxX, y: box.minY },
        { x: box.maxX, y: box.maxY },
        { x: box.minX, y: box.maxY },
      ]
    : [origin, add(origin, scale(forward, depth))]
  for (const corner of corners) {
    const d = { x: corner.x - origin.x, y: corner.y - origin.y }
    const f = dot(d, forward)
    const s = dot(d, across)
    if (f < forwardMin) forwardMin = f
    if (f > forwardMax) forwardMax = f
    if (s < acrossMin) acrossMin = s
    if (s > acrossMax) acrossMax = s
  }

  return {
    focalWall: wall,
    origin,
    forward,
    across,
    depth,
    forwardMin: Math.max(0, forwardMin),
    forwardMax,
    acrossMin,
    acrossMax,
  }
}

/**
 * A wall counts as this room's head only if it runs along a good share of the
 * room's longest wall; below that a doorway faces a stub, not a head.
 */
const FACING_SHARE = 0.5

/** A wall run shorter than this is a jamb or a stub, and gets dressed by nobody. */
export const MIN_WALL_FRONTAGE = 1.5
/** Two segments this close to collinear, end to end, are one wall. */
const COLLINEAR_TOLERANCE = 0.08

/**
 * The plan's wall segments joined back into the walls they came from.
 *
 * A parsed plan gives a wall as however many segments the source drew it in:
 * two 0.9 m fragments in a line are a 1.8 m wall, and measuring them
 * separately is what leaves both below the frontage minimum and a real wall
 * undressed. Joined end to end while the direction holds.
 */
export function mergedWallRuns(walls: readonly BriefWall[]): BriefWall[] {
  const used = new Array<boolean>(walls.length).fill(false)
  const out: BriefWall[] = []
  for (const [index, wall] of walls.entries()) {
    if (used[index]) continue
    used[index] = true
    let { ax, ay, bx, by } = wall
    const ids = [wall.id]
    let grew = true
    while (grew) {
      grew = false
      const direction = unit({ x: bx - ax, y: by - ay })
      for (const [other, next] of walls.entries()) {
        if (used[other]) continue
        const theirs = unit({ x: next.bx - next.ax, y: next.by - next.ay })
        // Same line, either way round, and touching at an end.
        if (Math.abs(Math.abs(dot(direction, theirs)) - 1) > COLLINEAR_TOLERANCE) continue
        const ends: [Vec2, Vec2][] = [
          [{ x: bx, y: by }, { x: next.ax, y: next.ay }],
          [{ x: bx, y: by }, { x: next.bx, y: next.by }],
          [{ x: ax, y: ay }, { x: next.ax, y: next.ay }],
          [{ x: ax, y: ay }, { x: next.bx, y: next.by }],
        ]
        const joint = ends.findIndex(([one, two]) => Math.hypot(one.x - two.x, one.y - two.y) <= COLLINEAR_TOLERANCE)
        if (joint < 0) continue
        const far = joint === 0 ? { x: next.bx, y: next.by } : joint === 1 ? { x: next.ax, y: next.ay } : joint === 2 ? { x: next.bx, y: next.by } : { x: next.ax, y: next.ay }
        if (joint < 2) {
          bx = far.x
          by = far.y
        } else {
          ax = far.x
          ay = far.y
        }
        used[other] = true
        ids.push(next.id)
        grew = true
      }
    }
    out.push({ id: ids.length === 1 ? wall.id : ids.join('+'), ax, ay, bx, by })
  }
  return out
}

/**
 * The longest unbroken stretch of a wall this room's floor runs along, as a
 * distance from the wall's own start and a length.
 *
 * Unbroken, because a buffet or a run of planters needs frontage it can
 * actually stand along, not the sum of two stretches either side of a
 * doorway. One-sided, because a wall with this room's floor on both sides is
 * a free-standing stub in the middle of it, and a stub is not a perimeter to
 * hang drapes on however long it is.
 */
function adjacentStretch(wall: BriefWall, view: FloorCells): { start: number; length: number } {
  const span = Math.hypot(wall.bx - wall.ax, wall.by - wall.ay)
  if (span <= 0) return { start: 0, length: 0 }
  const direction = { x: (wall.bx - wall.ax) / span, y: (wall.by - wall.ay) / span }
  const normal = perp(direction)
  const steps = Math.max(1, Math.round(span / view.size))
  const stride = span / steps
  let best = { start: 0, length: 0 }
  let from = 0
  let run = 0
  for (let index = 0; index < steps; index++) {
    const t = (index + 0.5) * stride
    const x = wall.ax + direction.x * t
    const y = wall.ay + direction.y * t
    // A cell and a half off the wall: the raster keeps a clearance band along
    // every wall, so the cell against it is never open and the first one that
    // can be is centred one and a half cells out.
    const reach = view.size * 1.5
    const near = isMain(view, x + normal.x * reach, y + normal.y * reach)
    const far = isMain(view, x - normal.x * reach, y - normal.y * reach)
    if (near !== far) {
      if (run === 0) from = index * stride
      run += stride
      if (run > best.length) best = { start: from, length: run }
    } else {
      run = 0
    }
  }
  return best
}

/** A stretch of wall this room can stand things along. */
interface WallSlot {
  readonly wall: BriefWall
  /** Metres of unbroken frontage the room has on it. */
  readonly length: number
  /** The middle of that frontage. */
  readonly mid: Vec2
  readonly along: Vec2
  readonly inward: Vec2
  /** How far the middle stands from the head of the room. */
  readonly forward: number
}

/**
 * Every wall this room runs along, longest frontage first.
 *
 * What a buffet, a bar, a backdrop and a hedge all need first: somewhere with
 * its back to something. Which side is inward is settled per wall from a
 * point inside the room, as the perimeter does it.
 */
function wallSlots(layout: Layout, walls: readonly BriefWall[]): WallSlot[] {
  const { frame, cells, inside } = layout
  const out: WallSlot[] = []
  for (const wall of mergedWallRuns(walls)) {
    const span = Math.hypot(wall.bx - wall.ax, wall.by - wall.ay)
    if (span <= 0) continue
    const stretch = adjacentStretch(wall, cells)
    if (stretch.length < MIN_WALL_FRONTAGE) continue
    const along = unit({ x: wall.bx - wall.ax, y: wall.by - wall.ay })
    const mid = add({ x: wall.ax, y: wall.ay }, scale(along, stretch.start + stretch.length / 2))
    const normal = perp(along)
    const toRoom = { x: inside.x - mid.x, y: inside.y - mid.y }
    const inward = dot(normal, toRoom) >= 0 ? normal : scale(normal, -1)
    const forward = dot({ x: mid.x - frame.origin.x, y: mid.y - frame.origin.y }, frame.forward)
    out.push({ wall, length: stretch.length, mid, along, inward, forward })
  }
  return out.sort((a, b) => b.length - a.length || a.wall.id.localeCompare(b.wall.id))
}

/** Is a long piece's whole footprint on clear floor? */
function runIsFree(
  cells: FloorCells,
  blocked: Uint8Array | null,
  centre: Vec2,
  along: Vec2,
  halfLength: number,
  halfWidth: number,
): boolean {
  const steps = Math.max(1, Math.ceil((halfLength * 2) / cells.size))
  for (let index = 0; index <= steps; index++) {
    const point = add(centre, scale(along, -halfLength + (index / steps) * halfLength * 2))
    if (!discIsFree(cells, blocked, point.x, point.y, halfWidth)) return false
  }
  return true
}

/**
 * Is there room for a piece standing with its back to something?
 *
 * Its own footprint cannot be tested: the raster keeps a clearance band along
 * every wall, so the floor under a counter pushed against one is never open
 * and every such piece would be refused. What has to be clear is the floor it
 * faces, which is also the floor it would be in the way of.
 */
function backToWallIsFree(
  cells: FloorCells,
  blocked: Uint8Array | null,
  back: Vec2,
  along: Vec2,
  inward: Vec2,
  halfLength: number,
  depth: number,
): boolean {
  const front = add(back, scale(inward, depth + 0.45))
  return runIsFree(cells, blocked, front, along, halfLength, 0.4)
}

/**
 * A repeatable wobble in [-1, 1) from a whole number.
 *
 * Planters set out on an exact pitch read as a guard of honour. A wobble that
 * is a function of the index keeps the plan reproducible — the same room
 * always comes out the same way — while looking like someone put them there.
 */
function jitter(seed: number): number {
  const value = Math.sin(seed * 12.9898) * 43758.5453
  return (value - Math.floor(value)) * 2 - 1
}

/**
 * The wall a room faces, for a room the plan does not name a focal wall for.
 *
 * The longest stretch of wall the room actually runs along — a room's head is
 * its broadest side — except that the wall you walk straight at from the
 * widest way in wins over one merely a little longer, because what a room
 * faces is what you see on entering it. `view` is the room's own floor, so a
 * wall shared with the hall next door counts for whichever room it borders.
 *
 * The main room never comes here: its focal wall is the model's to name.
 */
export function roomFocalWall(
  room: RoomCells,
  view: FloorCells,
  segments: readonly BriefWall[],
): BriefWall | null {
  const walls = mergedWallRuns(segments)
  const runs = walls.map((wall) => {
    const run = adjacentStretch(wall, view).length
    return run >= MIN_WALL_FRONTAGE ? run : 0
  })
  const longest = Math.max(0, ...runs)
  if (longest <= 0) return null

  // `doors` is sorted widest first, so this is the main way in.
  const door = room.doors[0]
  if (door) {
    // Step in through the opening and look across the room.
    const inward = { x: -door.nx, y: -door.ny }
    const start = { x: door.x + inward.x * 0.1, y: door.y + inward.y * 0.1 }
    let facing: number = -1
    let nearest = Infinity
    for (const [index, wall] of walls.entries()) {
      if ((runs[index] ?? 0) <= 0) continue
      const hit = nearestHit(start.x, start.y, inward.x, inward.y, [wall])
      if (hit < nearest) {
        nearest = hit
        facing = index
      }
    }
    if (facing >= 0 && (runs[facing] as number) >= longest * FACING_SHARE) return walls[facing] ?? null
  }

  // First in wall order on a tie, so the frame does not move between runs.
  let best: BriefWall | null = null
  let score = 0
  for (const [index, run] of runs.entries()) {
    if (run > score) {
      score = run
      best = walls[index] ?? null
    }
  }
  return best
}

/**
 * The head wall cut down to the part this room actually stands against.
 *
 * `roomFocalWall` answers with a merged run, which can be the whole length of
 * the building: collinear segments merge across the plan, so a side room's
 * head wall and the hall's are one line. The expander never notices, because
 * it frames the wall against the room's own cells. Anything that draws the
 * wall does notice, and a red line down the entire facade says nothing about
 * which room faces what.
 */
export function roomHeadFrontage(
  room: RoomCells,
  view: FloorCells,
  segments: readonly BriefWall[],
): BriefWall | null {
  const wall = roomFocalWall(room, view, segments)
  return wall ? clipToFrontage(wall, view) : null
}

/**
 * A wall cut down to the part of it one room actually stands against.
 *
 * Every frame is built from the midpoint of its focal wall, and a focal wall
 * is a merged run: collinear segments join across the whole plan, so one
 * "wall" can be the entire length of the building. On a twelve-room plan the
 * midpoint of that run sat inside a different room, and the hall laid its
 * stage and its mandap out from there — they were built in the room next door.
 */
function clipToFrontage(wall: BriefWall, view: FloorCells): BriefWall {
  const span = Math.hypot(wall.bx - wall.ax, wall.by - wall.ay)
  if (span <= 0) return wall
  const { start, length } = adjacentStretch(wall, view)
  if (length <= 0) return wall
  const dx = (wall.bx - wall.ax) / span
  const dy = (wall.by - wall.ay) / span
  return {
    id: wall.id,
    ax: wall.ax + dx * start,
    ay: wall.ay + dy * start,
    bx: wall.ax + dx * (start + length),
    by: wall.ay + dy * (start + length),
  }
}

/** The frame a room the model did not name a focal wall for is laid out in. */
function buildRoomFrame(room: RoomCells, view: FloorCells, walls: readonly BriefWall[]): Frame | null {
  const wall = roomHeadFrontage(room, view, walls)
  if (!wall) return null
  const across = room.bounds.maxX - room.bounds.minX
  const deep = room.bounds.maxY - room.bounds.minY
  return frameFrom(wall, room.centroid, room.bounds, walls, Math.hypot(across, deep))
}

/** A frame coordinate pair as a plan point. */
function at(frame: Frame, forward: number, across: number): Vec2 {
  return add(add(frame.origin, scale(frame.forward, forward)), scale(frame.across, across))
}

/** Clear distance from a point on the axis to the wall in a sideways direction. */
function lateralClearance(frame: Frame, forwardDistance: number, side: 1 | -1, walls: readonly BriefWall[]): number {
  const point = at(frame, forwardDistance, 0)
  const direction = scale(frame.across, side)
  const hit = nearestHit(point.x, point.y, direction.x, direction.y, walls)
  return Number.isFinite(hit) ? hit : 0
}

// ------------------------------------------------------------------- items --

function entryOf(catalogue: readonly DecorCatalogueEntry[], id: string): DecorCatalogueEntry | undefined {
  return catalogue.find((entry) => entry.id === id)
}

/**
 * A piece chosen by what it is, never by name.
 *
 * A slug written into the expander breaks the day the catalogue grows or a
 * venue ships its own: what this code needs is "something to put a drink on",
 * and the catalogue already says what each piece is — its category, how big it
 * is, how tall, what it mounts to. Ties break on id, so the same catalogue
 * always yields the same piece and a plan is reproducible.
 */
function pick(
  catalogue: readonly DecorCatalogueEntry[],
  accept: (entry: DecorCatalogueEntry) => boolean,
  rank: (entry: DecorCatalogueEntry) => number,
): DecorCatalogueEntry | undefined {
  let best: DecorCatalogueEntry | undefined
  let score = -Infinity
  for (const entry of catalogue) {
    if (!accept(entry)) continue
    const value = rank(entry)
    if (value > score || (value === score && best !== undefined && entry.id < best.id)) {
      score = value
      best = entry
    }
  }
  return best
}

const widthOf = (entry: DecorCatalogueEntry): number => entry.footprint[0]
const heightOf = (entry: DecorCatalogueEntry): number => entry.height
/** How slender a piece is: what tells a pedestal from a planter of the same height. */
const slenderness = (entry: DecorCatalogueEntry): number => entry.height / Math.max(0.1, Math.max(...entry.footprint))

/** A tall, shallow piece that stands across the head of the room — an arch or a screen. */
function backdropArch(catalogue: readonly DecorCatalogueEntry[], maxWidth: number): DecorCatalogueEntry | undefined {
  return pick(
    catalogue,
    (entry) =>
      entry.mount === 'floor' &&
      entry.height >= 2 &&
      entry.footprint[1] <= 0.8 &&
      entry.footprint[0] <= maxWidth,
    widthOf,
  )
}

/** The couple's own table: waist high, rectangular, and small enough for a riser. */
function sweetheartTable(catalogue: readonly DecorCatalogueEntry[], maxWidth: number): DecorCatalogueEntry | undefined {
  return pick(
    catalogue,
    (entry) =>
      entry.category === 'tables' &&
      entry.mount === 'floor' &&
      entry.shape !== 'round' &&
      entry.height >= 0.6 &&
      entry.height <= 0.95 &&
      entry.footprint[0] <= maxWidth,
    widthOf,
  )
}

/** A tall slim floral to flank something — the most slender of the tall ones. */
function flankingFloral(catalogue: readonly DecorCatalogueEntry[]): DecorCatalogueEntry | undefined {
  return pick(
    catalogue,
    (entry) =>
      entry.category === 'florals' && entry.mount === 'floor' && entry.height >= 1.2 && entry.footprint[0] <= 0.8,
    slenderness,
  )
}

/** Something wide enough to seat three — the piece a lounge is built around. */
function loungeSofa(catalogue: readonly DecorCatalogueEntry[]): DecorCatalogueEntry | undefined {
  return pick(
    catalogue,
    (entry) => entry.category === 'seating' && entry.mount === 'floor' && entry.footprint[0] >= SOFA_WIDTH,
    widthOf,
  )
}

/**
 * An armchair to set beside a sofa: roughly square, seat height. The height
 * bound is what keeps a ceremonial throne out of a conversation group.
 */
function accentChair(catalogue: readonly DecorCatalogueEntry[], sofaWidth: number): DecorCatalogueEntry | undefined {
  return pick(
    catalogue,
    (entry) =>
      entry.category === 'seating' &&
      entry.mount === 'floor' &&
      entry.height <= 1.2 &&
      entry.footprint[0] >= 0.55 &&
      entry.footprint[0] < Math.min(sofaWidth, SOFA_WIDTH) &&
      Math.max(...entry.footprint) / Math.min(...entry.footprint) <= 1.4,
    widthOf,
  )
}

/** A table you put a drink on from a sofa, as opposed to one you dine at. */
function lowTable(catalogue: readonly DecorCatalogueEntry[]): DecorCatalogueEntry | undefined {
  return pick(
    catalogue,
    (entry) => entry.category === 'tables' && entry.mount === 'floor' && entry.height < LOW_TABLE_HEIGHT,
    widthOf,
  )
}

/** A rug: flat, roughly square, and sized to a group of furniture rather than a hall. */
function loungeRug(catalogue: readonly DecorCatalogueEntry[]): DecorCatalogueEntry | undefined {
  return pick(
    catalogue,
    (entry) => {
      const long = Math.max(...entry.footprint)
      const short = Math.min(...entry.footprint)
      return (
        entry.category === 'flooring' &&
        entry.height <= 0.05 &&
        long >= 1.5 &&
        long <= 4.5 &&
        long / Math.max(0.1, short) <= 2
      )
    },
    (entry) => entry.footprint[0] * entry.footprint[1],
  )
}

/** A lamp or candelabra that stands on the floor and is tall enough to read by. */
function standingLight(catalogue: readonly DecorCatalogueEntry[]): DecorCatalogueEntry | undefined {
  return pick(
    catalogue,
    (entry) => entry.category === 'lighting' && entry.mount === 'floor' && entry.height >= 0.6,
    heightOf,
  )
}

function place(
  session: Session,
  entry: DecorCatalogueEntry,
  zone: Zone,
  position: Vector3Tuple,
  rotationY: number,
  itemScale = 1,
  /** False for a piece whose angle is its own — a chair on a ring, a planter. */
  square = true,
): PlacedDecor {
  const n = (session.counts.get(entry.id) ?? 0) + 1
  session.counts.set(entry.id, n)
  return {
    id: crypto.randomUUID(),
    decorId: entry.id,
    name: `${entry.name} ${n}`,
    position,
    rotationY: square ? snapYaw(rotationY, session.grammar) : rotationY,
    scale: itemScale,
    visible: true,
    colors: { ...zone.colors },
    lightIntensity: entry.emitsLight ? (zone.lightIntensity ?? 1.2) : 0,
    aiPlaced: true,
  }
}

/** A requested count, or null to let the room decide. */
function requested(zone: Zone, cap: number): number | null {
  return zone.count !== undefined && zone.count > 0 ? Math.min(zone.count, cap) : null
}

/** Height of a table's top — where a centrepiece stands. */
function tableTop(entry: DecorCatalogueEntry): number {
  return entry.height
}

/** One chair position around a table, in the table's local frame. */
interface Seat {
  readonly lx: number
  readonly lz: number
  /** Direction the chair faces, toward the table. */
  readonly fx: number
  readonly fz: number
}

/**
 * Seats around a table. A round table takes a ring; a rectangular one takes
 * chairs on an offset rectangle — three a side, one each end — because on a
 * circle or an ellipse the diagonal chairs' corners land inside the table.
 */
function tableSeats(count: number, table: DecorCatalogueEntry, chairWidth: number): Seat[] {
  const [width, depth] = table.footprint
  if (count <= 0) return []
  const seats: Seat[] = []

  if (table.shape === 'round') {
    const radius = width / 2 + CHAIR_GAP
    for (let k = 0; k < count; k++) {
      const angle = (k / count) * Math.PI * 2
      seats.push({
        lx: Math.cos(angle) * radius,
        lz: Math.sin(angle) * radius,
        fx: -Math.cos(angle),
        fz: -Math.sin(angle),
      })
    }
    return seats
  }

  const ends = count >= 4 ? 2 : 0
  const perSideA = Math.ceil((count - ends) / 2)
  const perSideB = count - ends - perSideA
  const spacing = Math.max(chairWidth + 0.15, 0.6)
  const side = (n: number, sign: 1 | -1): void => {
    const step = Math.min(spacing, n > 1 ? (width - 0.2) / (n - 1) : spacing)
    for (let i = 0; i < n; i++) {
      seats.push({ lx: (i - (n - 1) / 2) * step, lz: sign * (depth / 2 + CHAIR_GAP), fx: 0, fz: -sign })
    }
  }
  side(perSideA, 1)
  side(perSideB, -1)
  if (ends === 2) {
    seats.push({ lx: width / 2 + CHAIR_GAP, lz: 0, fx: -1, fz: 0 })
    seats.push({ lx: -(width / 2 + CHAIR_GAP), lz: 0, fx: 1, fz: 0 })
  }
  return seats
}

// ---------------------------------------------------------------- expanders --

/**
 * The stage set: riser against the focal wall, a backdrop behind it, an arch
 * and a sweetheart table on it, pedestal florals flanking it. One zone, because
 * a stage is one idea — and a riser with nothing on or behind it is a box.
 */
/** A focal piece deep enough to fill the riser — a mandap — rather than stand at its back. */
function isCanopy(entry: DecorCatalogueEntry, riserDepth: number): boolean {
  return entry.mount === 'floor' && entry.footprint[1] >= riserDepth * 0.6
}

function expandStage(
  zone: Zone,
  riser: DecorCatalogueEntry,
  layout: Layout,
  session: Session,
  catalogue: readonly DecorCatalogueEntry[],
  focal: DecorCatalogueEntry | undefined,
): PlacedDecor[] {
  const { frame, cells } = layout
  const [riserWidth, riserDepth] = riser.footprint
  const riserCentre = 0.15 + riserDepth / 2
  const out: PlacedDecor[] = [
    place(session, riser, zone, toWorld(at(frame, riserCentre, 0)), alongWall(frame.across)),
  ]

  const backdrop = zone.companionDecorId ? entryOf(catalogue, zone.companionDecorId) : undefined
  if (backdrop) {
    // Drapes repeat across the stage as far as the wall allows; a flower wall
    // is a single piece — a photo backdrop, not wallpaper.
    const wallHalf =
      Math.hypot(frame.focalWall.bx - frame.focalWall.ax, frame.focalWall.by - frame.focalWall.ay) / 2
    const panelWidth = backdrop.footprint[0]
    const offsets =
      backdrop.category === 'drapery' && panelWidth < riserWidth && wallHalf > panelWidth * 1.6
        ? [0, panelWidth + 0.2, -(panelWidth + 0.2)]
        : [0]
    for (const across of offsets) {
      if (Math.abs(across) + panelWidth / 2 > wallHalf - 0.3) continue
      const inset = backdrop.mount === 'wall' ? WALL_MOUNT_INSET : 0.3
      out.push(place(session, backdrop, zone, toWorld(at(frame, inset, across)), alongWall(frame.across)))
    }
  }

  // The hero piece is the focal zone's job when the plan has one; otherwise an
  // arch is part of dressing the stage. A canopy — a mandap — takes the whole
  // riser, and nothing else stands on it.
  const canopy = focal !== undefined && isCanopy(focal, riserDepth)
  const arch = focal ? undefined : backdropArch(catalogue, riserWidth)
  if (arch) {
    out.push(
      place(session, arch, zone, toWorld(at(frame, 0.15 + riserDepth * 0.35, 0), STAGE_HEIGHT), alongWall(frame.across)),
    )
  }
  const sweetheart = canopy ? undefined : sweetheartTable(catalogue, riserWidth * 0.6)
  if (sweetheart && riserDepth >= 2.2) {
    out.push(
      place(
        session,
        sweetheart,
        zone,
        toWorld(at(frame, 0.15 + riserDepth * 0.72, 0), STAGE_HEIGHT),
        alongWall(frame.across),
      ),
    )
  }
  const pedestal = flankingFloral(catalogue)
  if (pedestal) {
    for (const side of [1, -1] as const) {
      const point = at(frame, riserCentre - 0.2, side * (riserWidth / 2 + 0.7))
      if (!isMain(cells, point.x, point.y)) continue
      out.push(place(session, pedestal, zone, toWorld(point), faceToward(frame.forward)))
    }
  }
  return out
}

function expandFocal(zone: Zone, entry: DecorCatalogueEntry, layout: Layout, session: Session): PlacedDecor[] {
  const { frame } = layout
  if (layout.stageEnd !== null && entry.mount === 'floor') {
    // On the stage: a canopy centred on it, an arch toward its back so the
    // sweetheart table has the front.
    const riserDepth = layout.stageEnd - STAGE_APRON - 0.15
    const depth = isCanopy(entry, riserDepth) ? riserDepth / 2 : riserDepth * 0.35
    return [place(session, entry, zone, toWorld(at(frame, 0.15 + depth, 0), STAGE_HEIGHT), alongWall(frame.across))]
  }
  const offset = entry.mount === 'wall' ? WALL_MOUNT_INSET : FOCAL_OFFSET
  return [place(session, entry, zone, toWorld(at(frame, offset, 0)), alongWall(frame.across))]
}

function expandAisle(zone: Zone, entry: DecorCatalogueEntry, layout: Layout, session: Session): PlacedDecor[] {
  const { frame } = layout
  const start = (layout.stageEnd ?? FOCAL_OFFSET) + 0.6
  // With rows the runner ends where they do; otherwise it runs to the far wall.
  const end = layout.rowsEnd !== null ? layout.rowsEnd + 0.8 : frame.depth - 0.5
  const runLength = end - start
  if (runLength < 1) return []

  const authored = entry.footprint[1] > 0 ? entry.footprint[1] : RUNNER_LENGTH
  const runnerScale = clamp(runLength / authored, 0.4, 3)
  const centre = at(frame, start + runLength / 2, 0)
  return [place(session, entry, zone, toWorld(centre), faceToward(frame.forward), runnerScale)]
}

/**
 * How the rows will lie, worked out before any zone expands.
 *
 * The aisle (which must stop where the rows stop) and a table grid behind
 * the ceremony (which must start after them) both need to know, and neither
 * should depend on the order the model happened to list zones in.
 */
function rowsGeometry(
  zone: Zone,
  entry: DecorCatalogueEntry,
  frame: Frame,
  walls: readonly BriefWall[],
  stageEnd: number | null,
  fill: number,
): { perRow: number; rows: number; pitch: number; start: number; end: number; halfWidth: number } {
  const chairWidth = entry.footprint[0]
  const pitch = chairWidth + 0.1
  const start = (stageEnd ?? FOCAL_OFFSET) + FIRST_ROW

  const clearance = Math.min(
    lateralClearance(frame, start, 1, walls),
    lateralClearance(frame, start, -1, walls),
  )
  const seats = Math.floor((clearance - 0.4 - AISLE_HALF) / pitch)
  const perRow = Math.max(1, Math.min(MAX_PER_ROW, seats))

  const maxRows = Math.max(1, Math.floor((frame.depth - start - 1.0) / ROW_GAP) + 1)
  // An uncounted rows zone seats the room to its density, and never past two
  // thirds of the depth, or a hall becomes all chairs.
  const count =
    zone.count !== undefined && zone.count > 0
      ? zone.count
      : perRow * 2 * Math.max(2, Math.floor(maxRows * 0.66 * fill))
  const rows = Math.min(Math.ceil(count / (2 * perRow)), maxRows)
  const end = start + (rows - 1) * ROW_GAP + entry.footprint[1] / 2
  const halfWidth = AISLE_HALF + perRow * pitch + 0.3
  return { perRow, rows, pitch, start, end, halfWidth }
}

function expandRows(
  zone: Zone,
  entry: DecorCatalogueEntry,
  layout: Layout,
  session: Session,
  walls: readonly BriefWall[],
): PlacedDecor[] {
  const { frame } = layout
  const { perRow, rows, pitch, start } = rowsGeometry(zone, entry, frame, walls, layout.stageEnd, layout.fill)
  const count = zone.count !== undefined && zone.count > 0 ? zone.count : rows * perRow * 2
  // Chairs look back at the head of the room, so their front points against `forward`.
  const yaw = faceToward(scale(frame.forward, -1))
  const chairWidth = entry.footprint[0]

  const out: PlacedDecor[] = []
  for (let row = 0; row < rows && out.length < count; row++) {
    const forwardDistance = start + row * ROW_GAP
    for (let seat = 0; seat < perRow && out.length < count; seat++) {
      for (const side of [1, -1] as const) {
        if (out.length >= count) break
        const across = side * (AISLE_HALF + chairWidth / 2 + seat * pitch)
        out.push(place(session, entry, zone, toWorld(at(frame, forwardDistance, across)), yaw))
      }
    }
  }
  return out
}

function expandDanceFloor(zone: Zone, entry: DecorCatalogueEntry, layout: Layout, session: Session): PlacedDecor[] {
  const floor = layout.danceFloor
  if (!floor) return []
  const authored = Math.max(...entry.footprint) || 6
  return [place(session, entry, zone, toWorld(floor.centre), alongWall(layout.frame.across), floor.size / authored)]
}

/**
 * Forward distance where the first row of tables may start: past the stage
 * apron, past the rows, and past the dance floor, whichever reaches furthest.
 */
function tablesStart(layout: Layout, ring: number): number {
  const { frame, danceFloor } = layout
  const danceEnd = danceFloor
    ? dot({ x: danceFloor.centre.x - frame.origin.x, y: danceFloor.centre.y - frame.origin.y }, frame.forward) +
      danceFloor.size / 2 +
      0.3
    : -Infinity
  const head = Math.max(layout.rowsEnd ?? -Infinity, layout.stageEnd ?? -Infinity, danceEnd, frame.forwardMin)
  return head + ring + (layout.rowsEnd !== null && danceEnd === -Infinity ? 1.0 : 0.2)
}

/**
 * Guest tables over the free floor.
 *
 * Lattice points in the focal frame, kept where a disc the size of the table
 * and its chairs lies wholly on unclaimed main-room floor, nearest the head of
 * the room first. The count is the room's unless the plan holds it back.
 */
/**
 * Guest tables, at the largest table the room can actually hold.
 *
 * The plan names a table without knowing the room: a banquet round wants a
 * 3.8 m disc, and a hall whose clear span is four and a half metres has
 * nowhere to put one. Rather than seat nobody, the grid falls back through
 * the catalogue's tables — same category and mount, each smaller than the
 * last — until one fits. A cocktail table is a poor substitute for a round
 * of ten; no table at all is a worse one.
 */
function expandTableGrid(
  zone: Zone,
  entry: DecorCatalogueEntry,
  layout: Layout,
  session: Session,
  catalogue: readonly DecorCatalogueEntry[],
): PlacedDecor[] {
  const smaller = catalogue
    .filter(
      (other) =>
        other.category === entry.category &&
        other.mount === entry.mount &&
        Math.max(...other.footprint) < Math.max(...entry.footprint),
    )
    .sort((a, b) => Math.max(...b.footprint) - Math.max(...a.footprint) || a.id.localeCompare(b.id))
  for (const table of [entry, ...smaller]) {
    const laid = tableGridWith(zone, table, layout, session, catalogue)
    if (laid.length > 0) return laid
  }
  return []
}

function tableGridWith(
  zone: Zone,
  entry: DecorCatalogueEntry,
  layout: Layout,
  session: Session,
  catalogue: readonly DecorCatalogueEntry[],
): PlacedDecor[] {
  const { frame, cells, blocked } = layout
  const companion = zone.companionDecorId ? entryOf(catalogue, zone.companionDecorId) : undefined
  const centerpiece = zone.centerpieceDecorId ? entryOf(catalogue, zone.centerpieceDecorId) : undefined
  // Highboys take no chairs whatever the plan says. Told by height rather
  // than by width: a table you stand at is a metre or more, a table you sit
  // at is three quarters, and the widths stopped being a reliable signal the
  // day the catalogue started declaring what its meshes actually measure.
  const chairsPerTable = companion && entry.height <= SEATED_TABLE_HEIGHT ? 8 : 0

  // The disc a table needs: its chair ring, with the chairs' own depth and a
  // hand's breadth. Not half the aisle as well — that is the pitch's job — or
  // no table can stand near a wall.
  const chairDepth = companion?.footprint[1] ?? 0.5
  const ring =
    Math.max(...entry.footprint) / 2 + (chairsPerTable > 0 ? CHAIR_GAP + chairDepth / 2 + 0.1 : 0.15)
  const pitch = ring * 2 + TABLE_CLEARANCE
  const radius = ring + 0.15

  // Columns are centred across the room, so a plan reads as symmetric from
  // the head; a lattice anchored at one wall puts a table hard against it and
  // an odd gap at the other.
  const span = frame.acrossMax - frame.acrossMin
  const columns = Math.max(1, Math.floor((span - 2 * ring) / pitch) + 1)
  const acrossMid = (frame.acrossMin + frame.acrossMax) / 2

  // Rows reach the back of the room rather than stopping a pitch short of it.
  // Stepping blindly by the pitch from the front leaves whatever does not
  // divide evenly as bare floor at the far wall — six metres of it in a 30 m
  // hall, because the last row missed its place by a quarter of a metre. The
  // front is fixed (the dance floor ends there) so the slack is shared out
  // between the rows instead, which reads as a slightly looser pitch.
  const first = tablesStart(layout, ring)
  const last = frame.forwardMax - ring
  const rowCount = Math.max(1, Math.floor((last - first) / pitch) + 1)
  const rowStep = rowCount > 1 ? (last - first) / (rowCount - 1) : 0

  const candidates: { point: Vec2; forward: number; across: number }[] = []
  for (let row = 0; row < rowCount; row++) {
    const f = first + row * rowStep
    for (let column = 0; column < columns; column++) {
      const a = acrossMid + (column - (columns - 1) / 2) * pitch
      const point = at(frame, f, a)
      if (!discIsFree(cells, blocked, point.x, point.y, radius)) continue
      candidates.push({ point, forward: f, across: a })
    }
  }
  candidates.sort((p, q) => p.forward - q.forward || Math.abs(p.across) - Math.abs(q.across))

  const wanted = requested(zone, layout.cap) ?? Math.max(1, Math.round(candidates.length * layout.fill))
  const tableYaw = alongWall(frame.across)
  const top = tableTop(entry)
  const out: PlacedDecor[] = []

  for (const cell of spreadOverDepth(candidates, wanted)) {
    out.push(place(session, entry, zone, toWorld(cell.point), tableYaw))
    // Out to the back of the chairs, not to where they sit: a chair's own
    // depth carries it past the ring, and whatever is laid out last — the
    // planting — would otherwise stand in one.
    blockDisc(cells, blocked, cell.point.x, cell.point.y, ring + (chairsPerTable > 0 ? chairDepth / 2 : 0))
    if (centerpiece) {
      out.push(place(session, centerpiece, zone, toWorld(cell.point, top), tableYaw))
    }
    if (!companion || chairsPerTable === 0) continue

    const cos = Math.cos(tableYaw)
    const sin = Math.sin(tableYaw)
    for (const seat of tableSeats(chairsPerTable, entry, companion.footprint[0])) {
      // Table-local (x, z) rotated with the table; plan y is world -z.
      const wx = seat.lx * cos + seat.lz * sin
      const wz = -seat.lx * sin + seat.lz * cos
      const fx = seat.fx * cos + seat.fz * sin
      const fz = -seat.fx * sin + seat.fz * cos
      const chairPoint = { x: cell.point.x + wx, y: cell.point.y - wz }
      out.push(place(session, companion, zone, toWorld(chairPoint), faceToward({ x: fx, y: -fz })))
    }
  }
  return out
}

function expandPerimeter(
  zone: Zone,
  entry: DecorCatalogueEntry,
  layout: Layout,
  session: Session,
  brief: RoomBrief,
): PlacedDecor[] {
  const { frame, cells } = layout
  // This room's own frontage, joined back into whole walls and measured
  // against its floor — not every parsed segment. Dressing segments was what
  // smeared drapes over the stubs in the middle of a room and hung them at
  // whatever angle the fragment happened to run at.
  const slots = wallSlots(layout, brief.walls).filter((slot) => slot.wall.id !== frame.focalWall.id)
  if (slots.length === 0) return []

  const usable = slots.map((slot) => slot.length - 1.0)
  const total = usable.reduce((sum, value) => sum + Math.max(0, value), 0)
  if (total <= 0) return []

  // Cloth and garlands clothe the wall, so they run edge to edge and density
  // only thins them; everything else is spaced out along it. Drapes are cut
  // to the wall's height, and the wall is measured in cut panels.
  const clothes = entry.mount === 'wall' && (entry.category === 'drapery' || entry.category === 'florals')
  const itemScale =
    entry.mount === 'wall' && entry.category === 'drapery' ? clamp(layout.wallHeight / DRAPE_HEIGHT, 0.6, 1) : 1
  const width = Math.max(0.5, entry.footprint[0] * itemScale)
  let count =
    requested(zone, layout.cap) ??
    (clothes
      ? Math.max(1, Math.round((total / width) * (0.5 + layout.fill / 2)))
      : Math.max(2, Math.round((total / 6) * layout.fill)))
  if (entry.emitsLight) count = Math.min(count, Math.max(2, Math.floor(total / METRES_PER_UPLIGHT)))
  const spacing = total / count

  // Garlands hang in front of the drapes, not through them.
  const inset =
    entry.mount === 'wall' ? WALL_MOUNT_INSET + (entry.category === 'florals' ? 0.18 : 0) : PERIMETER_INSET
  // Two-tone drapes: every other panel swaps cloth and tieback, as a run of
  // red and gold is hung.
  const alternate: Zone = {
    ...zone,
    colors: { ...zone.colors, fabricColor: zone.colors.accentColor, accentColor: zone.colors.fabricColor },
  }
  const out: PlacedDecor[] = []
  let cursor = spacing / 2

  slots.forEach((slot, index) => {
    const along = usable[index] ?? 0
    if (along <= 0) return
    const direction = slot.along
    const inward = slot.inward
    // From the start of the stretch this room actually runs along.
    const a = add(slot.mid, scale(direction, -slot.length / 2))

    while (cursor <= along && out.length < count) {
      // Half a metre in from each end keeps items out of the corners.
      const point = add(add(a, scale(direction, 0.5 + cursor)), scale(inward, inset))
      cursor += spacing
      // Only this room's walls; the next room's wall is not its to dress.
      const probe = add(point, scale(inward, 0.6))
      if (!isMain(cells, probe.x, probe.y)) continue
      const yaw = entry.mount === 'wall' ? alongWall(direction) : faceToward(inward)
      const dressed = entry.category === 'drapery' && out.length % 2 === 1 ? alternate : zone
      out.push(place(session, entry, dressed, toWorld(point), yaw, itemScale))
      // A piece standing on the floor claims it, so the planting that comes
      // last does not put a palm through a candelabra. Wall pieces claim
      // nothing: they are on the wall, and the floor below them is free.
      if (entry.mount === 'floor') {
        blockDisc(cells, layout.blocked, point.x, point.y, Math.max(...entry.footprint) / 2 + 0.1)
      }
    }
    // Carry the remainder onto the next wall so spacing stays even at corners.
    cursor -= along
  })
  return out
}

/**
 * Lights and canopies over this room's floor only — never over the room next
 * door the lattice happens to reach. Big pieces (a 6 m canopy) tile at their own size;
 * small ones (a chandelier) spread to a count the floor area suggests.
 */
function expandCeilingGrid(zone: Zone, entry: DecorCatalogueEntry, layout: Layout, session: Session): PlacedDecor[] {
  const { frame, cells } = layout
  const y = layout.wallHeight - 0.2
  const lit: Zone = { ...zone, lightIntensity: zone.lightIntensity ?? 1.5 }
  const span = Math.max(...entry.footprint)
  const width = frame.acrossMax - frame.acrossMin
  const depth = frame.forwardMax - frame.forwardMin

  const points: { point: Vec2; forward: number }[] = []
  // A lattice wide enough to reach the corners; how many of its points are
  // actually hung is `wanted`, below. The two are not the same number: a grid
  // of three by six holds eighteen points whatever count asked for it.
  let wanted = requested(zone, layout.cap) ?? 0
  if (span >= 4) {
    // Tile the canopy at its own size, centred on the room.
    const cols = Math.max(1, Math.floor(width / span))
    const rows = Math.max(1, Math.floor(depth / span))
    const a0 = frame.acrossMin + (width - cols * span) / 2 + span / 2
    const f0 = frame.forwardMin + (depth - rows * span) / 2 + span / 2
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) points.push({ point: at(frame, f0 + j * span, a0 + i * span), forward: f0 + j * span })
    }
  } else {
    const area = cells.mainCount * cells.size * cells.size
    wanted =
      requested(zone, layout.cap) ??
      clamp(Math.round((area / M2_PER_CHANDELIER) * (0.6 + layout.fill * 0.8)), 2, MAX_CHANDELIERS)
    const cols = Math.max(1, Math.round(Math.sqrt((wanted * width) / Math.max(depth, 0.1))))
    const rows = Math.max(1, Math.ceil(wanted / cols))
    for (let j = 0; j < rows; j++) {
      const forward = frame.forwardMin + (depth * (j + 0.5)) / rows
      for (let i = 0; i < cols; i++) {
        points.push({ point: at(frame, forward, frame.acrossMin + (width * (i + 0.5)) / cols), forward })
      }
    }
  }

  // Thinned across the depth, not cut off at the front: a counted zone of
  // four chandeliers over a long hall hangs them down its length, rather than
  // filling the first row and leaving the back of the room dark.
  const over = points.filter(({ point }) => isMain(cells, point.x, point.y))
  const limit = wanted > 0 ? wanted : over.length
  return spreadOverDepth(over, limit).map(({ point }) => place(session, entry, lit, toWorld(point, y), 0))
}

function roomCentre(layout: Layout): Vec2 {
  const { frame } = layout
  return at(frame, (frame.forwardMin + frame.forwardMax) / 2, (frame.acrossMin + frame.acrossMax) / 2)
}

/**
 * The best pockets for a lounge, in order.
 *
 * A lounge wants a back and a corner of its own, so a cell scores on how far
 * into the room it is — away from the head, where the stage and the aisle are
 * — and on how close it sits to a wall. Distance between clusters needs no
 * term of its own: each one blocks a disc as it is taken, and the next has to
 * find clear floor anyway, which is the same rule the tables obey.
 */
function loungePockets(
  frame: Frame,
  cells: FloorCells,
  blocked: Uint8Array,
  radius: number,
  wanted: number,
): Vec2[] {
  const depth = Math.max(0.1, frame.forwardMax - frame.forwardMin)

  const scored: { centre: Vec2; score: number }[] = []
  for (let index = 0; index < cells.main.length; index++) {
    if (cells.main[index] !== 1 || blocked[index] === 1) continue
    const centre = cellCentre(cells, index)
    if (!discIsFree(cells, blocked, centre.x, centre.y, radius)) continue
    const d = { x: centre.x - frame.origin.x, y: centre.y - frame.origin.y }
    // How near the nearest wall is, looked for in eight directions.
    let back = LOUNGE_BACK_LOOK
    for (const [dx, dy] of TOWARD) {
      for (let reach = cells.size; reach < back; reach += cells.size) {
        if (isMain(cells, centre.x + dx * reach, centre.y + dy * reach)) continue
        back = reach
        break
      }
    }
    const into = (dot(d, frame.forward) - frame.forwardMin) / depth
    scored.push({ centre, score: into + (1 - back / LOUNGE_BACK_LOOK) * 1.2 })
  }
  scored.sort((a, b) => b.score - a.score || a.centre.x - b.centre.x || a.centre.y - b.centre.y)

  const out: Vec2[] = []
  for (const { centre } of scored) {
    if (out.length >= wanted) break
    if (!discIsFree(cells, blocked, centre.x, centre.y, radius)) continue
    blockDisc(cells, blocked, centre.x, centre.y, radius)
    out.push(centre)
  }
  return out
}

/** The pieces a lounge group is made of, and how much floor it needs. */
interface LoungeKit {
  readonly sofa: DecorCatalogueEntry
  readonly chair: DecorCatalogueEntry | undefined
  readonly table: DecorCatalogueEntry | undefined
  readonly rug: DecorCatalogueEntry | undefined
  readonly lamp: DecorCatalogueEntry | undefined
  /** How far a seat sits from the middle of the group. */
  readonly seatReach: number
  /** Clear floor the whole group needs, as a radius. */
  readonly radius: number
}

/**
 * What a lounge group is built from.
 *
 * The plan names the sofa, and may name the chair and the low table; the rest
 * is looked up by what it is. Resolved once, because the pre-pass has to know
 * how much floor to keep for each group before any zone expands.
 */
function loungeKit(
  zone: Zone,
  entry: DecorCatalogueEntry,
  catalogue: readonly DecorCatalogueEntry[],
): LoungeKit {
  // The plan chose the piece; it is the sofa unless it is not furniture at all.
  const sofa =
    entry.mount === 'floor' && entry.category === 'seating' ? entry : (loungeSofa(catalogue) ?? entry)
  const chair =
    (zone.companionDecorId ? entryOf(catalogue, zone.companionDecorId) : undefined) ??
    accentChair(catalogue, sofa.footprint[0])
  const table =
    (zone.centerpieceDecorId ? entryOf(catalogue, zone.centerpieceDecorId) : undefined) ?? lowTable(catalogue)
  // Sized from the table out: seats a comfortable reach away, and the disc has
  // to hold whichever of them is deepest.
  const seatReach = (table ? Math.max(...table.footprint) / 2 : 0.5) + 0.75
  return {
    sofa,
    chair,
    table,
    rug: loungeRug(catalogue),
    lamp: standingLight(catalogue),
    seatReach,
    radius: seatReach + Math.max(sofa.footprint[1], chair?.footprint[1] ?? 0.6) / 2 + 0.3,
  }
}

/**
 * A lounge group cut down until it fits.
 *
 * The full group — sofa, two chairs, a low table, a rug beneath and a lamp at
 * the shoulder — wants a clear disc a little over 2 m across. A 22 m² room
 * whose largest inscribed disc is 1.8 m has nowhere to put one, so
 * `loungePockets` answered with nothing and the zone placed nothing at all,
 * without a word: six rooms of a twelve-room plan came out holding four potted
 * palms each and nothing else.
 *
 * So the group gives things up in the order a person would. The rug and the
 * lamp are dressing. The chairs are the second seat. The table is what the
 * sofa faces. A sofa on its own is still somewhere to sit, and a room with one
 * reads as a room; a room with four palms in it reads as a mistake.
 */
function narrower(kit: LoungeKit): LoungeKit | null {
  if (kit.rug !== undefined || kit.lamp !== undefined) {
    return sized({ ...kit, rug: undefined, lamp: undefined })
  }
  // With nobody in the side chairs the sofa draws up to the table, so this
  // rung is a smaller disc and not just a shorter shopping list.
  if (kit.chair !== undefined) {
    const reach = (kit.table ? Math.max(...kit.table.footprint) / 2 : 0.5) + 0.45
    return sized({ ...kit, chair: undefined, seatReach: reach })
  }
  // Nothing left to face, so the seats close in on where the table stood.
  if (kit.table !== undefined) return sized({ ...kit, table: undefined, seatReach: 0.5 })
  return null
}

/** The clear disc a group needs, measured from the pieces it still has. */
function sized(kit: Omit<LoungeKit, 'radius'>): LoungeKit {
  const deepest = Math.max(kit.sofa.footprint[1], kit.chair?.footprint[1] ?? 0, kit.table?.footprint[1] ?? 0)
  return { ...kit, radius: kit.seatReach + deepest / 2 + 0.3 }
}

/**
 * How many lounge groups a room is worth. A `lounge` is one group — the
 * corner of a room you sit down in — and `loungeCluster` is as many as the
 * floor is worth.
 */
function loungeCount(zone: Zone, layout: Pick<Layout, 'cells' | 'fill' | 'cap'>): number {
  const asked = requested(zone, layout.cap)
  if (asked !== null) return asked
  if (zone.type === 'lounge') return 1
  const area = layout.cells.mainCount * layout.cells.size * layout.cells.size
  return clamp(Math.round((area / M2_PER_LOUNGE) * layout.fill), 1, MAX_LOUNGES)
}

/**
 * Lounges, as many as the room is worth.
 *
 * A cluster is a sofa with its back to a wall, two armchairs turned in on it,
 * a low table between them, a rug under the lot and a lamp at one shoulder —
 * a group you could sit down in, not a sofa standing alone in a corner, which
 * is what this used to place. Every piece is looked up by what it is: the
 * plan names the sofa, and may name the chair and the table, but nothing here
 * knows a slug.
 */
function expandLounge(
  zone: Zone,
  entry: DecorCatalogueEntry,
  layout: Layout,
  session: Session,
  catalogue: readonly DecorCatalogueEntry[],
): PlacedDecor[] {
  const { sofa, chair, table, rug, lamp, seatReach, radius } =
    layout.loungeFit ?? loungeKit(zone, entry, catalogue)
  const centre = roomCentre(layout)
  const out: PlacedDecor[] = []
  for (const [index, pocket] of layout.lounges.entries()) {
    // Open toward the middle of the room, as a group of seats should be.
    const facing = unit({ x: centre.x - pocket.x, y: centre.y - pocket.y })
    const across = perp(facing)
    const shoulder = index % 2 === 0 ? 1 : -1

    if (rug) {
      const span = radius * 2
      out.push(
        place(session, rug, zone, toWorld(pocket), alongWall(across), clamp(span / Math.max(...rug.footprint), 0.5, 1.6)),
      )
    }
    const sofaPoint = add(pocket, scale(facing, -(seatReach + sofa.footprint[1] / 2)))
    out.push(place(session, sofa, zone, toWorld(sofaPoint), faceToward(facing)))
    if (table) out.push(place(session, table, zone, toWorld(pocket), alongWall(across)))
    if (chair) {
      for (const side of [1, -1] as const) {
        const away = rotate(facing, side * LOUNGE_CHAIR_TURN)
        const seat = add(pocket, scale(away, seatReach + chair.footprint[1] / 2))
        if (!isMain(layout.cells, seat.x, seat.y)) continue
        out.push(place(session, chair, zone, toWorld(seat), faceToward(scale(away, -1))))
      }
    }
    if (lamp) {
      const beside = add(sofaPoint, scale(across, shoulder * (sofa.footprint[0] / 2 + 0.4)))
      if (isMain(layout.cells, beside.x, beside.y)) {
        out.push(place(session, lamp, zone, toWorld(beside), faceToward(facing)))
        // At the group's shoulder, which is the one piece of it that reaches
        // past the pocket the pre-pass claimed.
        blockDisc(layout.cells, layout.blocked, beside.x, beside.y, Math.max(...lamp.footprint) / 2 + 0.2)
      }
    }
  }
  return out
}

// ------------------------------------------------- the rest of the venue --

/** A dining chair: narrow, seat height, the sort that lines a long table. */
function diningChair(catalogue: readonly DecorCatalogueEntry[]): DecorCatalogueEntry | undefined {
  return pick(
    catalogue,
    (entry) =>
      entry.category === 'seating' && entry.mount === 'floor' && entry.height >= 0.7 && entry.footprint[0] <= 0.6,
    widthOf,
  )
}

/** A counter to serve from: waist high, wide, and something you stand behind. */
function counterLike(catalogue: readonly DecorCatalogueEntry[]): DecorCatalogueEntry | undefined {
  return pick(
    catalogue,
    (entry) =>
      entry.category === 'stations' &&
      entry.mount === 'floor' &&
      entry.height >= 0.9 &&
      entry.height <= 1.3 &&
      entry.footprint[0] >= 1.5,
    widthOf,
  )
}

/** What hangs on the wall behind a counter. */
function backOfHouse(catalogue: readonly DecorCatalogueEntry[]): DecorCatalogueEntry | undefined {
  return pick(catalogue, (entry) => entry.category === 'stations' && entry.mount === 'wall', widthOf)
}

/** A stool: narrow, and tall enough to sit at a counter. */
function stoolLike(
  catalogue: readonly DecorCatalogueEntry[],
  counterHeight: number,
): DecorCatalogueEntry | undefined {
  return pick(
    catalogue,
    (entry) =>
      entry.category === 'seating' &&
      entry.mount === 'floor' &&
      entry.footprint[0] <= 0.6 &&
      entry.height >= counterHeight - 0.35,
    heightOf,
  )
}

/** A platform to stand a band on: flat, wide, a step off the floor. */
function riserLike(catalogue: readonly DecorCatalogueEntry[], maxWidth: number): DecorCatalogueEntry | undefined {
  return pick(
    catalogue,
    (entry) =>
      entry.category === 'flooring' &&
      entry.height >= 0.2 &&
      entry.height <= 0.8 &&
      entry.footprint[0] >= 1.5 &&
      entry.footprint[0] <= maxWidth,
    widthOf,
  )
}

/** A prop small enough to stand on a riser or a plinth. */
function standProp(catalogue: readonly DecorCatalogueEntry[]): DecorCatalogueEntry | undefined {
  return pick(
    catalogue,
    (entry) =>
      entry.category === 'props' &&
      entry.mount === 'floor' &&
      entry.height <= 1.2 &&
      Math.max(...entry.footprint) <= 1,
    widthOf,
  )
}

/** Something to walk through: tall, shallow enough to stand in a doorway. */
function gateLike(catalogue: readonly DecorCatalogueEntry[]): DecorCatalogueEntry | undefined {
  return pick(
    catalogue,
    (entry) =>
      entry.mount === 'floor' && entry.height >= 2 && entry.footprint[1] <= 1.2 && entry.footprint[0] >= 1.5,
    widthOf,
  )
}

/** A board or easel to letter: narrow, about eye height. */
function signageLike(catalogue: readonly DecorCatalogueEntry[]): DecorCatalogueEntry | undefined {
  return pick(
    catalogue,
    (entry) =>
      entry.category === 'props' &&
      entry.mount === 'floor' &&
      entry.footprint[0] <= 0.9 &&
      entry.height >= 1.2 &&
      entry.height <= 2,
    heightOf,
  )
}

/** A lamp or lantern small enough to line a path with. */
function lanternLike(catalogue: readonly DecorCatalogueEntry[]): DecorCatalogueEntry | undefined {
  return pick(
    catalogue,
    (entry) =>
      entry.category === 'lighting' &&
      entry.mount === 'floor' &&
      entry.height >= 0.5 &&
      entry.height <= 1.4 &&
      entry.footprint[0] <= 0.8,
    heightOf,
  )
}

/** A long flat piece to walk down. */
function pathRunner(catalogue: readonly DecorCatalogueEntry[]): DecorCatalogueEntry | undefined {
  return pick(
    catalogue,
    (entry) =>
      entry.category === 'flooring' &&
      entry.height <= 0.05 &&
      Math.max(...entry.footprint) / Math.max(0.1, Math.min(...entry.footprint)) >= 3,
    (entry) => Math.max(...entry.footprint),
  )
}

/** Something wide and tall on a wall, to be photographed against. */
function backdropWall(catalogue: readonly DecorCatalogueEntry[]): DecorCatalogueEntry | undefined {
  return pick(
    catalogue,
    (entry) => entry.mount === 'wall' && entry.height >= 2 && entry.footprint[0] >= 1.5,
    widthOf,
  )
}

/** Something growing, to stand on the floor. */
function plantLike(catalogue: readonly DecorCatalogueEntry[]): DecorCatalogueEntry | undefined {
  return pick(catalogue, (entry) => entry.category === 'greenery' && entry.mount === 'floor', heightOf)
}

/**
 * Seated dining: long tables in parallel runs.
 *
 * Runs follow the room's long axis, because a hall reads as a hall down its
 * length and a run of tables across it reads as a barricade. Chairs go down
 * both sides at their own pitch and a line of centrepieces runs down the
 * middle of each table. Where `tableGrid` scatters rounds over whatever floor
 * is left, this is the dinner itself and claims the floor it needs.
 */
function expandDining(
  zone: Zone,
  entry: DecorCatalogueEntry,
  layout: Layout,
  session: Session,
  catalogue: readonly DecorCatalogueEntry[],
): PlacedDecor[] {
  // As the table grid does: a three-metre banquet table needs a room that can
  // take one, and a dinner at smaller tables beats no dinner.
  const smaller = catalogue
    .filter(
      (other) =>
        other.category === entry.category &&
        other.mount === entry.mount &&
        Math.max(...other.footprint) < Math.max(...entry.footprint),
    )
    .sort((a, b) => Math.max(...b.footprint) - Math.max(...a.footprint) || a.id.localeCompare(b.id))
  for (const table of [entry, ...smaller]) {
    const laid = diningWith(zone, table, layout, session, catalogue)
    if (laid.length > 0) return laid
  }
  return []
}

function diningWith(
  zone: Zone,
  entry: DecorCatalogueEntry,
  layout: Layout,
  session: Session,
  catalogue: readonly DecorCatalogueEntry[],
): PlacedDecor[] {
  const { frame, cells, blocked } = layout
  const chair = (zone.companionDecorId ? entryOf(catalogue, zone.companionDecorId) : undefined) ?? diningChair(catalogue)
  const centrepiece = zone.centerpieceDecorId ? entryOf(catalogue, zone.centerpieceDecorId) : undefined

  const long = Math.max(...entry.footprint)
  const short = Math.min(...entry.footprint)
  const chairDepth = chair?.footprint[1] ?? 0.5
  const halfWidth = short / 2 + (chair ? CHAIR_GAP + chairDepth : 0.1)

  // Down the room's own length, whichever way that runs in this frame.
  const deep = frame.forwardMax - frame.forwardMin
  const wide = frame.acrossMax - frame.acrossMin
  const lengthwise = deep >= wide
  const along = lengthwise ? frame.forward : frame.across
  const point = (down: number, over: number): Vec2 =>
    lengthwise ? at(frame, down, over) : at(frame, over, down)

  const runStart = lengthwise ? tablesStart(layout, long / 2) : frame.acrossMin + long / 2
  const runEnd = (lengthwise ? frame.forwardMax : frame.acrossMax) - long / 2
  const overMin = lengthwise ? frame.acrossMin : frame.forwardMin
  const overMax = lengthwise ? frame.acrossMax : frame.forwardMax
  const pitch = halfWidth * 2 + DINING_AISLE
  const runs = Math.max(1, Math.floor((overMax - overMin) / pitch))
  const overMid = (overMin + overMax) / 2
  const perRun = Math.max(1, Math.floor((runEnd - runStart + DINING_GAP) / (long + DINING_GAP)))

  const candidates: { centre: Vec2; over: number; forward: number }[] = []
  for (let run = 0; run < runs; run++) {
    const over = overMid + (run - (runs - 1) / 2) * pitch
    for (let index = 0; index < perRun; index++) {
      const down = runStart + index * (long + DINING_GAP)
      const centre = point(down, over)
      if (!runIsFree(cells, blocked, centre, along, long / 2, halfWidth)) continue
      candidates.push({ centre, over, forward: lengthwise ? down : over })
    }
  }
  candidates.sort((a, b) => a.forward - b.forward || Math.abs(a.over) - Math.abs(b.over))
  const wanted = requested(zone, layout.cap) ?? Math.max(1, Math.round(candidates.length * layout.fill))

  const tableYaw = alongWall(along)
  const lateral = perp(along)
  const chairPitch = (chair?.footprint[0] ?? 0.5) + 0.1
  const seats = chair ? Math.max(1, Math.floor(long / chairPitch)) : 0
  const out: PlacedDecor[] = []
  for (const table of spreadOverDepth(candidates, wanted)) {
    out.push(place(session, entry, zone, toWorld(table.centre), tableYaw))
    blockFrameRect(cells, blocked, table.centre, along, lateral, -long / 2, long / 2, -halfWidth, halfWidth)
    if (chair) {
      for (let seat = 0; seat < seats; seat++) {
        const offset = (seat - (seats - 1) / 2) * chairPitch
        for (const side of [1, -1] as const) {
          const at2 = add(
            add(table.centre, scale(along, offset)),
            scale(lateral, side * (short / 2 + CHAIR_GAP + chairDepth / 2)),
          )
          if (!isMain(cells, at2.x, at2.y)) continue
          out.push(place(session, chair, zone, toWorld(at2), faceToward(scale(lateral, -side))))
        }
      }
    }
    if (centrepiece) {
      const spacing = Math.max(1, zone.spacing ?? 1.4)
      const along2 = Math.max(1, Math.floor(long / spacing))
      for (let index = 0; index < along2; index++) {
        const offset = (index - (along2 - 1) / 2) * spacing
        out.push(
          place(session, centrepiece, zone, toWorld(add(table.centre, scale(along, offset)), tableTop(entry)), tableYaw),
        )
      }
    }
  }
  return out
}

/**
 * Counters end to end along a wall, with the floor in front kept clear.
 *
 * A buffet is a queue as much as it is food: two metres of service floor is
 * blocked in front of the run so the tables do not close in on it.
 */
function expandBuffet(
  zone: Zone,
  entry: DecorCatalogueEntry,
  layout: Layout,
  session: Session,
  catalogue: readonly DecorCatalogueEntry[],
  walls: readonly BriefWall[],
): PlacedDecor[] {
  const { frame, cells, blocked } = layout
  const counter = entry.mount === 'floor' ? entry : (counterLike(catalogue) ?? entry)
  const behind = (zone.companionDecorId ? entryOf(catalogue, zone.companionDecorId) : undefined) ?? backOfHouse(catalogue)

  const width = counter.footprint[0]
  const depth = counter.footprint[1]
  // The longest wall first, but a wall whose frontage another zone has already
  // taken is no use, so the next one is tried rather than giving up.
  for (const slot of wallSlots(layout, walls)) {
    if (slot.wall.id === frame.focalWall.id || slot.length < width + 0.4) continue
    const fits = Math.max(1, Math.floor(slot.length / (width + BUFFET_GAP)))
    const wanted = Math.min(fits, requested(zone, layout.cap) ?? Math.max(1, Math.round(fits * (0.4 + layout.fill))))
    const total = wanted * width + (wanted - 1) * BUFFET_GAP

    const out: PlacedDecor[] = []
    for (let index = 0; index < wanted; index++) {
      const offset = -total / 2 + width / 2 + index * (width + BUFFET_GAP)
      const base = add(slot.mid, scale(slot.along, offset))
      const front = add(base, scale(slot.inward, depth / 2 + WALL_BACK_GAP))
      if (!backToWallIsFree(cells, blocked, base, slot.along, slot.inward, width / 2, depth)) continue
      out.push(place(session, counter, zone, toWorld(front), faceToward(slot.inward)))
      if (behind) {
        const hung = add(base, scale(slot.inward, behind.mount === 'wall' ? WALL_MOUNT_INSET : behind.footprint[1] / 2))
        out.push(place(session, behind, zone, toWorld(hung), alongWall(slot.along)))
      }
    }
    if (out.length === 0) continue
    // The counters, and the floor guests queue on in front of them.
    blockFrameRect(
      cells, blocked, slot.mid, slot.inward, slot.along,
      0, depth + BUFFET_SERVICE, -total / 2 - 0.3, total / 2 + 0.3,
    )
    return out
  }
  return []
}

/**
 * A bar: a counter with its back to a wall away from the head of the room, a
 * shelf hung behind it, and stools along the front.
 */
function expandBar(
  zone: Zone,
  entry: DecorCatalogueEntry,
  layout: Layout,
  session: Session,
  catalogue: readonly DecorCatalogueEntry[],
  walls: readonly BriefWall[],
): PlacedDecor[] {
  const { frame, cells, blocked } = layout
  const counter = entry.mount === 'floor' ? entry : (counterLike(catalogue) ?? entry)
  const shelf = backOfHouse(catalogue)
  const stool = (zone.companionDecorId ? entryOf(catalogue, zone.companionDecorId) : undefined) ?? stoolLike(catalogue, counter.height)

  const width = counter.footprint[0]
  const depth = counter.footprint[1]
  // Nobody wants the bar at the head of the room; the far wall is where it goes.
  const slots = wallSlots(layout, walls)
    .filter((candidate) => candidate.wall.id !== frame.focalWall.id && candidate.length >= width + 0.6)
    .sort((a, b) => b.forward - a.forward || a.wall.id.localeCompare(b.wall.id))
  const slot = slots.find((candidate) =>
    backToWallIsFree(cells, blocked, candidate.mid, candidate.along, candidate.inward, width / 2, depth),
  )
  if (!slot) return []

  const front = add(slot.mid, scale(slot.inward, depth / 2 + WALL_BACK_GAP))
  const out: PlacedDecor[] = [place(session, counter, zone, toWorld(front), faceToward(slot.inward))]
  if (shelf) {
    const hung = add(slot.mid, scale(slot.inward, shelf.mount === 'wall' ? WALL_MOUNT_INSET : shelf.footprint[1] / 2))
    out.push(place(session, shelf, zone, toWorld(hung), alongWall(slot.along)))
  }
  if (stool) {
    const pitch = stool.footprint[0] + 0.25
    const count = Math.max(1, Math.floor(width / pitch))
    const stand = add(front, scale(slot.inward, depth / 2 + stool.footprint[1] / 2 + 0.25))
    for (let index = 0; index < count; index++) {
      const seat = add(stand, scale(slot.along, (index - (count - 1) / 2) * pitch))
      if (!discIsFree(cells, blocked, seat.x, seat.y, stool.footprint[0] / 2)) continue
      out.push(place(session, stool, zone, toWorld(seat), faceToward(scale(slot.inward, -1))))
    }
  }
  blockFrameRect(
    cells, blocked, slot.mid, slot.inward, slot.along,
    0, depth + BAR_SERVICE, -width / 2 - 0.4, width / 2 + 0.4,
  )
  return out
}

/**
 * The band, beside the main stage.
 *
 * Never in front of it: the riser is offset across the frame past the focal
 * piece's half width, and pushed further out until it finds floor no other
 * zone has claimed — which is what keeps it off the aisle and the dance floor.
 */
function expandMusicStage(
  zone: Zone,
  entry: DecorCatalogueEntry,
  layout: Layout,
  session: Session,
  catalogue: readonly DecorCatalogueEntry[],
): PlacedDecor[] {
  const { frame, cells, blocked } = layout
  const riser = entry.mount === 'floor' ? entry : (riserLike(catalogue, frame.acrossMax - frame.acrossMin) ?? entry)
  const prop = (zone.companionDecorId ? entryOf(catalogue, zone.companionDecorId) : undefined) ?? standProp(catalogue)

  const halfWidth = riser.footprint[0] / 2
  const halfDepth = riser.footprint[1] / 2
  const forward = frame.forwardMin + halfDepth + 0.15
  const clear = layout.focalHalfWidth + MUSIC_STAGE_GAP + halfWidth

  for (const side of [1, -1] as const) {
    for (let across = clear; across + halfWidth <= frame.acrossMax; across += 0.5) {
      const centre = at(frame, forward, side * across)
      // Its back is to the head wall, like the main stage's.
      const back = at(frame, frame.forwardMin, side * across)
      if (!backToWallIsFree(cells, blocked, back, frame.across, frame.forward, halfWidth, halfDepth * 2)) continue
      const yaw = alongWall(frame.across)
      const out: PlacedDecor[] = [place(session, riser, zone, toWorld(centre), yaw)]
      blockFrameRect(
        cells, blocked, centre, frame.forward, frame.across,
        -halfDepth - 0.3, halfDepth + 0.6, -halfWidth - 0.3, halfWidth + 0.3,
      )
      if (prop) {
        const count = clamp(requested(zone, layout.cap) ?? Math.max(1, Math.round(riser.footprint[0] / 1.2)), 1, 4)
        const pitch = riser.footprint[0] / (count + 1)
        for (let index = 0; index < count; index++) {
          const stand = add(centre, scale(frame.across, (index + 1) * pitch - riser.footprint[0] / 2))
          out.push(place(session, prop, zone, toWorld(stand, riser.height), faceToward(frame.forward)))
        }
      }
      return out
    }
  }
  return []
}

/**
 * The arrival: a gate across the way in, signage beside it, florals flanking
 * it and a lantern either side, all turned to face whoever is walking up.
 */
function expandEntrance(
  zone: Zone,
  entry: DecorCatalogueEntry,
  layout: Layout,
  session: Session,
  catalogue: readonly DecorCatalogueEntry[],
): PlacedDecor[] {
  const { cells, blocked } = layout
  const door = layout.doors.find((candidate) => candidate.toRoomId === 'outside') ?? layout.doors[0]
  if (!door) return []

  const gate = entry.mount === 'floor' && entry.height >= 1.5 ? entry : (gateLike(catalogue) ?? entry)
  const inward = { x: -door.nx, y: -door.ny }
  const along = perp(inward)
  const mouth = { x: door.x, y: door.y }

  // Wide enough to read as a way through, scaled to the opening it stands in.
  const opening = Math.max(door.widthM, 1.6)
  const gateScale = clamp(opening / Math.max(0.5, gate.footprint[0]), 0.6, 1.6)
  const span = gate.footprint[0] * gateScale
  const stand = add(mouth, scale(inward, gate.footprint[1] / 2 + 0.4))
  const out: PlacedDecor[] = []
  if (isMain(cells, stand.x, stand.y)) {
    out.push(place(session, gate, zone, toWorld(stand), alongWall(along), gateScale))
  }

  const floral = flankingFloral(catalogue)
  if (floral) {
    for (const side of [1, -1] as const) {
      const spot = add(stand, scale(along, side * (span / 2 + floral.footprint[0] / 2 + 0.2)))
      if (!discIsFree(cells, blocked, spot.x, spot.y, floral.footprint[0] / 2)) continue
      out.push(place(session, floral, zone, toWorld(spot), faceToward(inward)))
      blockDisc(cells, blocked, spot.x, spot.y, floral.footprint[0] / 2 + 0.15)
    }
  }
  const lantern = lanternLike(catalogue)
  if (lantern) {
    for (const side of [1, -1] as const) {
      const spot = add(add(stand, scale(inward, 1.6)), scale(along, side * (span / 2 + 0.3)))
      if (!discIsFree(cells, blocked, spot.x, spot.y, lantern.footprint[0] / 2)) continue
      out.push(place(session, lantern, zone, toWorld(spot), faceToward(scale(inward, -1))))
      blockDisc(cells, blocked, spot.x, spot.y, lantern.footprint[0] / 2 + 0.15)
    }
  }
  const sign = (zone.companionDecorId ? entryOf(catalogue, zone.companionDecorId) : undefined) ?? signageLike(catalogue)
  if (sign) {
    const spot = add(add(stand, scale(inward, 1.2)), scale(along, span / 2 + sign.footprint[0] / 2 + 0.9))
    if (discIsFree(cells, blocked, spot.x, spot.y, sign.footprint[0] / 2)) {
      out.push(place(session, sign, zone, toWorld(spot), faceToward(scale(inward, -1))))
      blockDisc(cells, blocked, spot.x, spot.y, sign.footprint[0] / 2 + 0.15)
    }
  }
  // The way in stays a way in.
  blockFrameRect(cells, blocked, mouth, inward, along, 0, ENTRANCE_CLEAR, -span / 2 - 1, span / 2 + 1)
  return out
}

/**
 * A dressed path from the way in toward the head of the room.
 *
 * Not the ceremony aisle — that is `aisle`, which runs out from the stage
 * between the chairs. This is the walk from the door.
 */
function expandWalkway(
  zone: Zone,
  entry: DecorCatalogueEntry,
  layout: Layout,
  session: Session,
  catalogue: readonly DecorCatalogueEntry[],
): PlacedDecor[] {
  const { frame, cells, blocked } = layout
  const door = layout.doors.find((candidate) => candidate.toRoomId === 'outside') ?? layout.doors[0]
  if (!door) return []

  const runner = entry.mount === 'floor' ? entry : (pathRunner(catalogue) ?? entry)
  const head = at(frame, FOCAL_OFFSET + 1.2, 0)
  const from = add({ x: door.x, y: door.y }, scale({ x: -door.nx, y: -door.ny }, ENTRANCE_CLEAR))
  const span = { x: head.x - from.x, y: head.y - from.y }
  const length = Math.hypot(span.x, span.y)
  if (length < 2) return []
  const direction = scale(span, 1 / length)
  const sideways = perp(direction)

  const width = Math.min(...runner.footprint)
  const authored = Math.max(...runner.footprint)
  const centre = add(from, scale(direction, length / 2))
  const out: PlacedDecor[] = []
  if (runIsFree(cells, blocked, centre, direction, length / 2, width / 2)) {
    out.push(place(session, runner, zone, toWorld(centre), faceToward(direction), clamp(length / authored, 0.3, 4)))
  }

  const post = (zone.companionDecorId ? entryOf(catalogue, zone.companionDecorId) : undefined) ?? lanternLike(catalogue)
  if (post) {
    const pitch = Math.max(1.5, zone.spacing ?? WALKWAY_PITCH)
    const off = width / 2 + post.footprint[0] / 2 + 0.3
    for (let along = pitch; along < length - 0.5; along += pitch) {
      for (const side of [1, -1] as const) {
        const spot = add(add(from, scale(direction, along)), scale(sideways, side * off))
        if (!discIsFree(cells, blocked, spot.x, spot.y, post.footprint[0] / 2)) continue
        out.push(place(session, post, zone, toWorld(spot), faceToward(scale(sideways, -side))))
        blockDisc(cells, blocked, spot.x, spot.y, post.footprint[0] / 2 + 0.1)
      }
    }
  }
  blockFrameRect(cells, blocked, centre, direction, sideways, -length / 2, length / 2, -width / 2 - 0.2, width / 2 + 0.2)
  return out
}

/**
 * Somewhere to be photographed: a backdrop on a wall away from the head, with
 * the floor in front of it kept clear so there is room to stand back.
 */
function expandPhotoOp(
  zone: Zone,
  entry: DecorCatalogueEntry,
  layout: Layout,
  session: Session,
  catalogue: readonly DecorCatalogueEntry[],
  walls: readonly BriefWall[],
): PlacedDecor[] {
  const { frame, cells, blocked } = layout
  const backdrop = entry.mount === 'wall' ? entry : (backdropWall(catalogue) ?? entry)
  const width = backdrop.footprint[0]
  const door = layout.doors.find((candidate) => candidate.toRoomId === 'outside') ?? layout.doors[0]

  // Near the way in if there is one, and never the wall the room faces.
  const slots = wallSlots(layout, walls).filter(
    (candidate) => candidate.wall.id !== frame.focalWall.id && candidate.length >= width + 0.4,
  )
  const nearest = door
    ? [...slots].sort(
        (a, b) =>
          Math.hypot(a.mid.x - door.x, a.mid.y - door.y) - Math.hypot(b.mid.x - door.x, b.mid.y - door.y) ||
          a.wall.id.localeCompare(b.wall.id),
      )
    : slots
  // Somewhere with floor to stand back into, not merely somewhere with a wall.
  const slot = nearest.find((candidate) =>
    backToWallIsFree(cells, blocked, candidate.mid, candidate.along, candidate.inward, width / 2, backdrop.footprint[1]),
  )
  if (!slot) return []

  const face = add(slot.mid, scale(slot.inward, backdrop.mount === 'wall' ? WALL_MOUNT_INSET : backdrop.footprint[1] / 2))
  const out: PlacedDecor[] = [place(session, backdrop, zone, toWorld(face), alongWall(slot.along))]

  const prop =
    (zone.companionDecorId ? entryOf(catalogue, zone.companionDecorId) : undefined) ??
    standProp(catalogue) ??
    lanternLike(catalogue)
  if (prop) {
    const spot = add(add(slot.mid, scale(slot.along, width / 2 + prop.footprint[0] / 2 + 0.2)), scale(slot.inward, 0.5))
    if (discIsFree(cells, blocked, spot.x, spot.y, prop.footprint[0] / 2)) {
      out.push(place(session, prop, zone, toWorld(spot), faceToward(slot.inward)))
      blockDisc(cells, blocked, spot.x, spot.y, prop.footprint[0] / 2 + 0.15)
    }
  }
  // Room to stand back and take the picture.
  blockFrameRect(cells, blocked, slot.mid, slot.inward, slot.along, 0, PHOTO_CLEAR, -width / 2 - 0.4, width / 2 + 0.4)
  return out
}

/**
 * Greenery in the corners, beside the doors, and along whatever wall nothing
 * else has taken.
 *
 * Set out on a pitch with a wobble, because planters on an exact spacing read
 * as a guard of honour rather than as planting.
 */
function expandGreenery(
  zone: Zone,
  entry: DecorCatalogueEntry,
  layout: Layout,
  session: Session,
  catalogue: readonly DecorCatalogueEntry[],
  walls: readonly BriefWall[],
): PlacedDecor[] {
  const { frame, cells, blocked } = layout
  const plant = entry.mount === 'floor' ? entry : (plantLike(catalogue) ?? entry)
  const radius = Math.max(...plant.footprint) / 2

  const spots: Vec2[] = []
  // Everything stands its own radius plus the wall band off the wall: the
  // raster keeps no open floor closer than that, so a planter set flush would
  // be refused for standing on nothing.
  const off = radius + WALL_STANDOFF
  // The corners first: a palm in a corner is the oldest trick there is.
  const inset = off
  for (const [down, over] of [
    [frame.forwardMin + inset, frame.acrossMin + inset],
    [frame.forwardMin + inset, frame.acrossMax - inset],
    [frame.forwardMax - inset, frame.acrossMin + inset],
    [frame.forwardMax - inset, frame.acrossMax - inset],
  ] as const) {
    spots.push(at(frame, down, over))
  }
  // Then either side of every way in.
  for (const door of layout.doors) {
    const inward = { x: -door.nx, y: -door.ny }
    const along = perp(inward)
    for (const side of [1, -1] as const) {
      spots.push(add(add({ x: door.x, y: door.y }, scale(inward, off)), scale(along, side * (door.widthM / 2 + radius + 0.2))))
    }
  }
  // Then along the walls, on a wobbling pitch.
  const pitch = Math.max(1.5, zone.spacing ?? GREENERY_PITCH)
  let seed = 0
  for (const slot of wallSlots(layout, walls)) {
    const steps = Math.floor(slot.length / pitch)
    for (let index = 0; index < steps; index++) {
      seed += 1
      const offset = -slot.length / 2 + (index + 0.5) * pitch + jitter(seed) * pitch * 0.25
      const stand = off + jitter(seed * 7) * 0.15
      spots.push(add(add(slot.mid, scale(slot.along, offset)), scale(slot.inward, stand)))
    }
  }

  const free = spots.filter((spot) => isMain(cells, spot.x, spot.y) && discIsFree(cells, blocked, spot.x, spot.y, radius))
  const wanted = requested(zone, layout.cap) ?? Math.max(1, Math.round(free.length * (0.3 + layout.fill * 0.5)))

  const centre = roomCentre(layout)
  const out: PlacedDecor[] = []
  for (const [index, spot] of free.entries()) {
    if (out.length >= wanted) break
    if (!discIsFree(cells, blocked, spot.x, spot.y, radius)) continue
    // A little more than it occupies, so two planters are not shoulder to shoulder.
    blockDisc(cells, blocked, spot.x, spot.y, radius + 0.35)
    const turn = unit({ x: centre.x - spot.x, y: centre.y - spot.y })
    out.push(place(session, plant, zone, toWorld(spot), faceToward(turn) + jitter(index * 3) * 0.3))
  }
  void catalogue
  return out
}

function expandAccent(zone: Zone, entry: DecorCatalogueEntry, layout: Layout, session: Session): PlacedDecor[] {
  const { frame, cells } = layout
  const anchor: ZoneAnchor = zone.anchor ?? 'beside-focal'
  const inRoom = faceToward(frame.forward)

  if (anchor === 'beside-focal') {
    // A pair, mirrored about the room's centre line. Alternating single items
    // was a coin toss that came up the same way twice often enough to leave
    // one side of a stage bare — a wedding flanks its head symmetrically.
    const forward = layout.stageEnd !== null ? layout.stageEnd - STAGE_APRON + 0.3 : FOCAL_OFFSET
    const across = layout.focalHalfWidth + 1.4 + entry.footprint[0] / 2
    return mirroredPair(frame, forward, across)
      .filter((point) => isMain(cells, point.x, point.y))
      .map((point) => place(session, entry, zone, toWorld(point), inRoom))
  }

  if (anchor === 'entrance') {
    // Where people actually come in: the widest door to the street, or failing
    // that the widest door at all. `doors` is sorted widest first and the
    // normal points out through the opening, so this is a step back inside it.
    const door = layout.doors.find((entry) => entry.toRoomId === 'outside') ?? layout.doors[0]
    if (door) {
      const out = { x: door.nx, y: door.ny }
      const step = add({ x: door.x, y: door.y }, scale(out, -(1.0 + entry.footprint[1] / 2)))
      // Beside the opening, not in it — whichever side of the way in is floor.
      const aside = perp(out)
      const clear = door.widthM / 2 + entry.footprint[0] / 2 + 0.2
      const sides = [1, -1].map((side) => add(step, scale(aside, side * clear)))
      const point = sides.find((candidate) => isMain(cells, candidate.x, candidate.y)) ?? step
      // Facing the door, so it greets whoever walks in.
      return [place(session, entry, zone, toWorld(point), faceToward(out))]
    }
    // A room with no way in at all: the far end, stepped aside.
    const point = at(frame, Math.max(1, frame.forwardMax - 1.2), 1.2)
    return [place(session, entry, zone, toWorld(point), faceToward(scale(frame.forward, -1)))]
  }

  // 'corner': cycle the main room's corners, nearest the head of the room first.
  const inset = 0.9
  const reach = Math.max(...entry.footprint) / 2
  // A corner a buffet or a planter already took is not a corner any more, so
  // what is wanted is the nearest floor to it that nothing has claimed — as
  // near the corner as the room actually leaves.
  const nearCorner = (corner: Vec2): Vec2 | null => {
    let best: Vec2 | null = null
    let nearest = CORNER_SEARCH * CORNER_SEARCH
    for (let index = 0; index < cells.main.length; index++) {
      if (cells.main[index] !== 1 || layout.blocked[index] === 1) continue
      const spot = cellCentre(cells, index)
      const away = (spot.x - corner.x) ** 2 + (spot.y - corner.y) ** 2
      if (away >= nearest) continue
      if (!discIsFree(cells, layout.blocked, spot.x, spot.y, reach)) continue
      nearest = away
      best = spot
    }
    return best
  }
  const corners = [
    at(frame, frame.forwardMin + inset, frame.acrossMin + inset),
    at(frame, frame.forwardMin + inset, frame.acrossMax - inset),
    at(frame, frame.forwardMax - inset, frame.acrossMin + inset),
    at(frame, frame.forwardMax - inset, frame.acrossMax - inset),
  ]
    .map(nearCorner)
    .filter((corner): corner is Vec2 => corner !== null)
  const corner = corners[session.cornerIndex % Math.max(1, corners.length)]
  session.cornerIndex += 1
  if (!corner) return []
  blockDisc(cells, layout.blocked, corner.x, corner.y, reach + 0.15)
  const centre = roomCentre(layout)
  return [place(session, entry, zone, toWorld(corner), faceToward(unit({ x: centre.x - corner.x, y: centre.y - corner.y })))]
}

// -------------------------------------------------------------------- main --

/**
 * What a room has to be before a zone may stand in it.
 *
 * A zone whose room fails is dropped rather than shrunk: a 1.2 m dance floor
 * is worse than no dance floor, and a riser in a 4 m² pocket is what made a
 * cupboard look like a venue. Absent means always allowed — the pieces that
 * dress a wall or a ceiling ask nothing of the floor.
 *
 * The numbers are the smallest room each zone reads as itself in, measured
 * against the placeable floor the raster leaves rather than the gross area,
 * which is why they are lower than a tape measure would suggest: a 25 m² hall
 * is about 36 m² of room.
 */
interface Precondition {
  /** Placeable floor, in square metres. */
  readonly areaM2?: number
  /** Longest unbroken stretch of wall the room runs along. */
  readonly frontageM?: number
  /** Diameter of the largest disc the room holds. */
  readonly clearSpanM?: number
  /** A way in, for the zones built around one. */
  readonly needsDoor?: boolean
  /** A stage to stand beside. */
  readonly needsStage?: boolean
}

const ZONE_NEEDS: Readonly<Partial<Record<ZoneType, Precondition>>> = {
  // A head wall has to be wide enough to read as the head of a room.
  stage: { areaM2: 18, frontageM: 4 },
  focal: { areaM2: 18, frontageM: 4 },
  // Rows need somewhere to run to.
  rows: { areaM2: 22, clearSpanM: 6 },
  aisle: { areaM2: 22, clearSpanM: 6 },
  danceFloor: { areaM2: 28, clearSpanM: 3.5 },
  tableGrid: { areaM2: 14 },
  dining: { areaM2: 14 },
  buffet: { areaM2: 9, frontageM: 3 },
  bar: { areaM2: 9, frontageM: 3 },
  loungeCluster: { areaM2: 9 },
  lounge: { areaM2: 9 },
  musicStage: { areaM2: 18, needsStage: true },
  entrance: { needsDoor: true },
  walkway: { needsDoor: true },
}

/** Why a zone was not laid out, in the words the log wants. */
function unmetBy(zone: Zone, room: RoomFit): string | null {
  const needs = ZONE_NEEDS[zone.type]
  if (!needs) return null
  if (needs.areaM2 !== undefined && room.areaM2 < needs.areaM2) {
    return `needs ${needs.areaM2} m² of floor, room has ${room.areaM2.toFixed(1)}`
  }
  if (needs.frontageM !== undefined && room.frontageM < needs.frontageM) {
    return `needs ${needs.frontageM} m of wall, longest run is ${room.frontageM.toFixed(1)}`
  }
  if (needs.clearSpanM !== undefined && room.clearSpanM < needs.clearSpanM) {
    return `needs ${needs.clearSpanM} m of clear span, room holds ${room.clearSpanM.toFixed(1)}`
  }
  if (needs.needsDoor === true && !room.hasDoor) return 'needs a way in, room has none'
  if (needs.needsStage === true && !room.hasStage) return 'needs a stage to stand beside'
  return null
}

/** What a room measures, for deciding what may stand in it. */
interface RoomFit {
  readonly areaM2: number
  readonly frontageM: number
  readonly clearSpanM: number
  readonly hasDoor: boolean
  readonly hasStage: boolean
}

/**
 * Zones whose pieces stand on their own, and so may be varied.
 *
 * Everything else has pieces that must match: the chairs round one table, the
 * panels of one drape run, the tiles of one floor. A run of lanterns down a
 * walkway or planters along a wall has no such bond, and a catalogue of a
 * hundred pieces used as one piece repeated is the look this is for.
 *
 * Not `accent`, though it is a run of sorts: accents go down as mirrored
 * pairs either side of the head, and a pair whose halves differ is not a pair.
 */
const VARIED: ReadonlySet<ZoneType> = new Set<ZoneType>(['perimeter', 'greenery', 'walkway'])


/**
 * An alternate for a piece: the same kind of thing, near enough the same size
 * that nothing already placed has to move.
 */
function alternatesFor(
  entry: DecorCatalogueEntry,
  catalogue: readonly DecorCatalogueEntry[],
): DecorCatalogueEntry[] {
  // A piece hung on a wall or a ceiling was placed at an inset chosen for its
  // own size, and a run of drapes has to reach the same floor: those keep the
  // old rule, never bigger and much the same height.
  //
  // A piece standing on the floor does not. Measured against the named piece
  // in both dimensions and in height, a 1 m potted palm had nought alternates
  // out of seven plants — three were wider, four were a different height —
  // and a 0.38 m pedestal had nought out of eighteen florals, so every run was
  // the same piece repeated however wide the catalogue was. Standing things of
  // different heights together is what an arrangement is; the only real bound
  // is the floor, and `fitsWhere` checks that at the spot the swap would go.
  const wall = entry.mount !== 'floor'
  return catalogue
    .filter(
      (other) =>
        other.id !== entry.id &&
        other.category === entry.category &&
        other.mount === entry.mount &&
        // Round matters for a table, whose chairs are laid out from it, and for
        // a floor covering that has to read as one shape. It does not matter
        // for a planter: the potted palm is marked round and no other plant
        // is, so this one test alone left a run of palms with nothing to vary
        // to.
        (!SHAPE_MATTERS.has(entry.category) || other.shape === entry.shape) &&
        other.footprint[0] >= entry.footprint[0] * 0.5 &&
        other.footprint[1] >= entry.footprint[1] * 0.5 &&
        (wall
          ? other.footprint[0] <= entry.footprint[0] &&
            other.footprint[1] <= entry.footprint[1] &&
            Math.abs(other.height - entry.height) <= 0.8
          : other.footprint[0] <= entry.footprint[0] * MAX_ALTERNATE_GROWTH &&
            other.footprint[1] <= entry.footprint[1] * MAX_ALTERNATE_GROWTH),
    )
    .sort((a, b) => a.id.localeCompare(b.id))
}

/** How much larger than the piece it stands in for a floor alternate may be. */
const MAX_ALTERNATE_GROWTH = 1.8
/** Where a round piece and a square one are not interchangeable. */
const SHAPE_MATTERS: ReadonlySet<string> = new Set(['tables', 'flooring'])

/**
 * Whether a piece would stand on open floor where another one is standing.
 *
 * The corners of the circumscribed square, so the answer does not depend on
 * which way the piece is turned. Open floor already excludes the clearance
 * band along every wall, which is the thing a larger substitute used to end up
 * inside.
 */
function fitsWhere(cells: FloorCells, at: PlacedDecor, entry: DecorCatalogueEntry): boolean {
  const reach = Math.hypot(entry.footprint[0], entry.footprint[1]) / 2
  const x = at.position[0]
  const y = -at.position[2]
  for (const [dx, dy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
    if (!isMain(cells, x + dx * reach, y + dy * reach)) return false
  }
  return true
}

/**
 * The order zones are laid out in, whatever order the plan listed them.
 *
 * Everything here competes for the same floor, and a zone that runs first
 * takes what it needs: the head of the room, then the ways through it, then
 * the ceremony, then the pieces that want a wall, then the seats, and only
 * then the tables that fill whatever is left. Left in the plan's own order a
 * lattice of tables listed first would stand in the doorway and leave the
 * band nowhere to set up, which is the same reason the stage and the dance
 * floor were measured ahead of everything else to begin with. Zones of one
 * type keep the order the plan gave them.
 */
const ZONE_ORDER: readonly ZoneType[] = [
  'stage',
  'focal',
  'musicStage',
  'entrance',
  'walkway',
  'aisle',
  'rows',
  'danceFloor',
  // The dinner before the buffet that serves it: a counter takes its depth
  // plus two metres of queue off the room, and in a five-metre-deep dining
  // room that is the floor the tables needed. The buffet still finds a wall
  // afterwards — the tables lay out down the middle and leave the edges.
  'dining',
  'buffet',
  'bar',
  'photoOp',
  'loungeCluster',
  'lounge',
  'tableGrid',
  'perimeter',
  'ceilingGrid',
  'accent',
  // Last: planting goes wherever the room still has a gap, which it cannot
  // know until everything that was actually chosen has been put down.
  'greenery',
]
const ZONE_RANK: ReadonlyMap<ZoneType, number> = new Map(ZONE_ORDER.map((type, index) => [type, index]))

/** What every room's layout shares, resolved once from the options. */
interface Sizing {
  readonly fill: number
  readonly cap: number
  readonly wallHeight: number
}

/**
 * The zones written for one room: the ones that name it, plus the ones
 * written for every room. A zone that names no room is for the main room,
 * which is what a plan written before rooms existed meant by all of them.
 */
function zonesFor(zones: readonly Zone[], roomId: string): Zone[] {
  return zones.filter((zone) => {
    const named = zone.room ?? ''
    if (named === '') return roomId === 'main'
    return named === 'all' || named === roomId
  })
}

/** Zone types whose piece is the one thing a room is built around. */
const HERO_ZONES: ReadonlySet<ZoneType> = new Set<ZoneType>(['focal', 'stage'])

/**
 * One room's zones, with any hero another room has already taken replaced.
 *
 * A second mandap is not a second centrepiece, it is a mistake the eye catches
 * immediately: the venue has one ceremony. The same goes for the stage. Where
 * the catalogue has something close, the room gets that instead — two rooms
 * with different backdrops is a dressed venue — and where it has nothing, the
 * room goes without and the log says why.
 */
function soleHeroes(
  zones: readonly Zone[],
  claimed: Set<string>,
  catalogue: readonly DecorCatalogueEntry[],
  roomId: string,
  onDropped?: (zone: Zone, room: string, reason: string) => void,
): Zone[] {
  const out: Zone[] = []
  for (const zone of zones) {
    if (!HERO_ZONES.has(zone.type)) {
      out.push(zone)
      continue
    }
    if (!claimed.has(zone.decorId)) {
      claimed.add(zone.decorId)
      out.push(zone)
      continue
    }
    const entry = entryOf(catalogue, zone.decorId)
    const spare = entry
      ? alternatesFor(entry, catalogue).find((other) => !claimed.has(other.id))
      : undefined
    if (!spare) {
      onDropped?.(zone, roomId, `${zone.decorId} is already the head of another room`)
      continue
    }
    claimed.add(spare.id)
    out.push({ ...zone, decorId: spare.id })
  }
  return out
}

/**
 * Expands every zone of a plan into placed decor, room by room and in zone
 * order within each room.
 *
 * Each room is laid out in its own frame, off its own floor: the raster hands
 * back a mask per room, and a room's view of it puts that mask where the main
 * room's used to be, so every expander below reads "the room" and gets the one
 * it is working in. Names carry across rooms, so the second round table in the
 * ante-room is `Round Table 6`, not a second `Round Table 1`.
 *
 * Before any zone expands, the ones that claim floor — stage, rows, dance
 * floor — are measured and their cells blocked, so a table grid listed first
 * still keeps clear of a dance floor listed last. The result is unvalidated:
 * run it through `validatePlacement` before it reaches the store.
 */
export function expandPlan(
  plan: DecorationPlan,
  brief: RoomBrief,
  catalogue: readonly DecorCatalogueEntry[],
  options: ExpandOptions = {},
): PlacedDecor[] {
  const density = options.density ?? 'balanced'
  const cells = rasterizeFloor(
    brief.walls,
    { minX: brief.bounds.minX, maxX: brief.bounds.maxX, minY: -brief.bounds.maxZ, maxY: -brief.bounds.minZ },
    brief.axis.x,
    brief.axis.y,
  )
  const sizing: Sizing = {
    fill: DENSITY_FILL[density],
    cap: DENSITY_CAPS[density],
    wallHeight: options.wallHeight ?? DEFAULT_WALL_HEIGHT,
  }
  const session: Session = { counts: new Map(), accentSide: 1, cornerIndex: 0, grammar: [] }

  const out: PlacedDecor[] = []
  // A hero belongs to one room. Rooms are dressed one at a time and each asks
  // the catalogue for itself, so two of them asking for the mandap both got
  // one — a venue with two weddings in it. Claimed as they are used, in room
  // order, so the main room keeps the piece it was given and the next room
  // that wants it takes the closest thing the catalogue still has.
  const claimed = new Set<string>()
  for (const room of cells.rooms) {
    const zones = soleHeroes(zonesFor(plan.zones, room.id), claimed, catalogue, room.id, options.onZoneDropped)
    if (zones.length === 0) continue
    const view = roomView(cells, room)
    // The model names the focal wall of the room it was briefed on — the main
    // one. A side room's head is read off its own shape.
    const frame = room.id === 'main' ? buildFrame(plan, brief, room, view) : buildRoomFrame(room, view, brief.walls)
    if (!frame) continue
    const inside = room.id === 'main' ? { x: brief.axis.x, y: brief.axis.y } : room.centroid
    out.push(...expandRoom(zones, frame, view, inside, room, brief, catalogue, sizing, session, options.onZoneDropped))
  }
  return out
}

/** Lays out one room: the floor-claiming zones first, then every zone in order. */
function expandRoom(
  zones: readonly Zone[],
  frame: Frame,
  cells: FloorCells,
  inside: Vec2,
  room: RoomCells,
  brief: RoomBrief,
  catalogue: readonly DecorCatalogueEntry[],
  sizing: Sizing,
  session: Session,
  onDropped?: (zone: Zone, room: string, reason: string) => void,
): PlacedDecor[] {
  const doors = room.doors
  const zoneOf = (type: Zone['type']): Zone | undefined => zones.find((zone) => zone.type === type)
  const entryFor = (zone: Zone | undefined): DecorCatalogueEntry | undefined =>
    zone ? entryOf(catalogue, zone.decorId) : undefined

  const blocked = new Uint8Array(cells.main.length)

  // Every piece this room places is turned to one of its own wall directions.
  const slots = wallSlots(
    { frame, cells, inside, doors, blocked, fill: sizing.fill, cap: sizing.cap, wallHeight: sizing.wallHeight,
      focalHalfWidth: 1.2, stageEnd: null, rowsEnd: null, danceFloor: null, lounges: [], loungeZone: null,
      loungeFit: null },
    brief.walls,
  )
  session.grammar = wallGrammar(slots)

  // What this room can hold, and so which zones may stand in it at all.
  const fit: RoomFit = {
    areaM2: room.areaM2,
    frontageM: Math.max(0, ...slots.map((slot) => slot.length)),
    clearSpanM: room.inscribedM * 2,
    hasDoor: doors.length > 0,
    hasStage: zones.some((zone) => zone.type === 'stage'),
  }
  const held: Zone[] = []
  for (const zone of zones) {
    const unmet = unmetBy(zone, fit)
    if (unmet === null) held.push(zone)
    else onDropped?.(zone, room.id, unmet)
  }
  zones = held

  // ---- the stage claims the head of the room ------------------------------
  const riser = entryFor(zoneOf('stage'))
  let stageEnd: number | null = null
  if (riser) {
    stageEnd = 0.15 + riser.footprint[1] + STAGE_APRON
    const half = riser.footprint[0] / 2 + 1.6
    blockFrameRect(cells, blocked, frame.origin, frame.forward, frame.across, 0, stageEnd, -half, half)
  }

  // ---- rows claim a block behind the head, and the aisle through them ------
  const rowsZone = zoneOf('rows')
  const rowsEntry = entryFor(rowsZone)
  let rowsEnd: number | null = null
  if (rowsZone && rowsEntry) {
    const rows = rowsGeometry(rowsZone, rowsEntry, frame, brief.walls, stageEnd, sizing.fill)
    rowsEnd = rows.end
    blockFrameRect(cells, blocked, frame.origin, frame.forward, frame.across, rows.start - 0.6, rows.end + 0.6, -rows.halfWidth, rows.halfWidth)
    blockFrameRect(cells, blocked, frame.origin, frame.forward, frame.across, 0, rows.end + 1.0, -(AISLE_HALF + 0.3), AISLE_HALF + 0.3)
  }

  // ---- the dance floor sits in front of whatever is at the head ------------
  let danceFloor: Layout['danceFloor'] = null
  const danceEntry = entryFor(zoneOf('danceFloor'))
  if (danceEntry) {
    const authored = Math.max(...danceEntry.footprint) || 6
    // Scaled to the hall: a sixth of its area's square root, so a 200 m² room
    // gets a 3.5 m floor and a ballroom the full 6 m. It is never allowed to
    // eat the tables — a small hall's guests sit, they do not all dance at once.
    const area = cells.mainCount * cells.size * cells.size
    let size = clamp(Math.sqrt(area) * 0.24, 3.5, authored)
    const front = (rowsEnd ?? stageEnd ?? frame.forwardMin) + 0.6
    let centre = at(frame, front + size / 2, 0)
    // Shrink rather than skip when the room is tight around it.
    while (size > 3.5 && !discIsFree(cells, null, centre.x, centre.y, size * 0.5)) {
      size -= 0.5
      centre = at(frame, front + size / 2, 0)
    }
    if (discIsFree(cells, null, centre.x, centre.y, Math.min(size * 0.5, 1.75))) {
      danceFloor = { centre, size }
      const half = size / 2 + 0.3
      blockFrameRect(cells, blocked, frame.origin, frame.forward, frame.across, front - 0.3, front + size + 0.3, -half, half)
    }
  }

  // ---- lounges take their floor before the tables do -----------------------
  // A group of seats is as much a claim on the room as a dance floor, and
  // running it after a lattice of tables leaves it nowhere to stand: a lavish
  // plan filled the hall and then had no clear disc left for a single sofa.
  const loungeZone = zoneOf('loungeCluster') ?? zoneOf('lounge') ?? null
  const loungeEntry = entryFor(loungeZone ?? undefined)
  let lounges: readonly Vec2[] = []
  let loungeFit: LoungeKit | null = null
  if (loungeZone && loungeEntry) {
    const wanted = loungeCount(loungeZone, { cells, fill: sizing.fill, cap: sizing.cap })
    for (let kit: LoungeKit | null = loungeKit(loungeZone, loungeEntry, catalogue); kit; kit = narrower(kit)) {
      // A little past the group itself: the lamp stands off the sofa's shoulder
      // and the rug runs under the lot, and neither is inside `kit.radius`.
      const margin = kit.rug !== undefined || kit.lamp !== undefined ? 0.5 : 0.15
      const pockets = loungePockets(frame, cells, blocked, kit.radius + margin, wanted)
      if (pockets.length === 0) continue
      lounges = pockets
      loungeFit = kit
      break
    }
  }

  const focalEntry = entryFor(zoneOf('focal'))
  const layout: Layout = {
    frame,
    cells,
    inside,
    doors,
    blocked,
    fill: sizing.fill,
    cap: sizing.cap,
    wallHeight: sizing.wallHeight,
    focalHalfWidth: focalEntry ? focalEntry.footprint[0] / 2 : riser ? riser.footprint[0] / 2 : 1.2,
    loungeFit,
    stageEnd,
    rowsEnd,
    danceFloor,
    lounges,
    loungeZone,
  }
  const out: PlacedDecor[] = []
  const ordered = [...zones].sort(
    (a, b) => (ZONE_RANK.get(a.type) ?? ZONE_ORDER.length) - (ZONE_RANK.get(b.type) ?? ZONE_ORDER.length),
  )
  for (const zone of ordered) {
    const entry = entryOf(catalogue, zone.decorId)
    if (!entry) continue
    const before = out.length
    switch (zone.type) {
      case 'stage':
        out.push(...expandStage(zone, entry, layout, session, catalogue, focalEntry))
        break
      case 'focal':
        out.push(...expandFocal(zone, entry, layout, session))
        break
      case 'aisle':
        out.push(...expandAisle(zone, entry, layout, session))
        break
      case 'rows':
        out.push(...expandRows(zone, entry, layout, session, brief.walls))
        break
      case 'danceFloor':
        out.push(...expandDanceFloor(zone, entry, layout, session))
        break
      case 'tableGrid':
        out.push(...expandTableGrid(zone, entry, layout, session, catalogue))
        break
      case 'perimeter':
        out.push(...expandPerimeter(zone, entry, layout, session, brief))
        break
      case 'ceilingGrid':
        out.push(...expandCeilingGrid(zone, entry, layout, session))
        break
      case 'lounge':
      case 'loungeCluster':
        // Only the zone the pockets were measured for; a plan that asks for
        // both would otherwise stand two sofas in each of them.
        if (zone === layout.loungeZone) out.push(...expandLounge(zone, entry, layout, session, catalogue))
        break
      case 'accent':
        out.push(...expandAccent(zone, entry, layout, session))
        break
      case 'dining':
        out.push(...expandDining(zone, entry, layout, session, catalogue))
        break
      case 'buffet':
        out.push(...expandBuffet(zone, entry, layout, session, catalogue, brief.walls))
        break
      case 'bar':
        out.push(...expandBar(zone, entry, layout, session, catalogue, brief.walls))
        break
      case 'musicStage':
        out.push(...expandMusicStage(zone, entry, layout, session, catalogue))
        break
      case 'entrance':
        out.push(...expandEntrance(zone, entry, layout, session, catalogue))
        break
      case 'walkway':
        out.push(...expandWalkway(zone, entry, layout, session, catalogue))
        break
      case 'photoOp':
        out.push(...expandPhotoOp(zone, entry, layout, session, catalogue, brief.walls))
        break
      case 'greenery':
        out.push(...expandGreenery(zone, entry, layout, session, catalogue, brief.walls))
        break
    }
    // A run of pieces reads as a collection when they differ and as wallpaper
    // when they do not. Four identical planters in a row was the single thing
    // that made a dressed room look undressed, and swapping every third one
    // still left three of four the same.
    //
    // So each piece in turn takes the next thing that fits: the one the plan
    // named leads, and after it every alternate the catalogue can offer, round
    // and round. Six planters are six kinds of planter where six exist, and
    // the same six every time — the order is the catalogue's, never chance.
    if (VARIED.has(zone.type)) {
      const pool = [entry, ...alternatesFor(entry, catalogue)]
      let nth = 0
      for (let index = before; index < out.length && pool.length > 1; index++) {
        const piece = out[index] as PlacedDecor
        if (piece.decorId !== entry.id) continue
        const swapped = pool[nth % pool.length] as DecorCatalogueEntry
        nth += 1
        if (swapped.id === entry.id) continue
        // A bigger piece only where the floor is bigger too.
        const grows =
          swapped.footprint[0] > entry.footprint[0] || swapped.footprint[1] > entry.footprint[1]
        if (grows && !fitsWhere(cells, piece, swapped)) continue
        out[index] = { ...piece, decorId: swapped.id, name: `${swapped.name} ${nth}` }
      }
    }
  }
  return out
}

/** The wall segment a plan treats as its head, resolved as the expander does. */
export function focalWallIdOf(plan: DecorationPlan, brief: RoomBrief): string | null {
  return resolveFocalWall(plan, brief)?.id ?? null
}
