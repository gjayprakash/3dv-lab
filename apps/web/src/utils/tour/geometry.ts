import type { Point2D, WallPath } from '../../types'
import type { PlanBounds } from '../wallGeometry'
import { distanceToSegment, nearestHit, segmentsOf, type Segment } from '../spawn'

/**
 * Rooms, doorways and elbow room, worked out from the walls.
 *
 * The plan model has none of these. It has polylines lifted out of a PDF and
 * nothing that says which side of a line is floor, so a tour that walks through
 * rooms has to find the rooms first.
 *
 * Two measurements do it. For each cell of a grid, the distance to the nearest
 * wall, and whether the cell is boxed in.
 *
 * Distance gives the walls (at zero), the open middles of rooms (further from a
 * wall than a doorway's half-width can reach), and the clearance a camera needs
 * to keep off things. Label those open middles and they come out one island per
 * room, separated by the doorways too narrow to qualify; flood them back over
 * the floor and wherever two labels meet is a doorway.
 *
 * Boxed-in gives indoors. It has to be asked separately, by casting rays and
 * seeing whether they all hit something, because the cheaper trick — flooding
 * inwards from the edge of the plan and calling whatever it reaches outdoors —
 * only holds where every way in is a narrow door. A banqueting venue has
 * colonnades and openings metres wide, and the flood walks straight through
 * them into the main hall, which then reads as a car park. Asking each cell
 * whether it is surrounded costs more and is right on both.
 */

/** Grid step in metres. Small enough to resolve a doorway, large enough to stay quick. */
const CELL = 0.15
/** Half a wall's drawn thickness. Below this a cell is inside the wall. */
const WALL_HALF = 0.09
/** Clearance that means "in a room" rather than "in the way between rooms". */
const ROOM_CLEARANCE = 0.55
/**
 * Half the width of the narrowest gap a walker is routed through.
 *
 * A person and a door frame, not a camera and a margin — the route only has to
 * exist here. How much room the walk actually keeps off the walls and the
 * furniture is the director's business, and it is more than this.
 */
const PASSABLE = 0.3
/** How far outside the building the tour stands before walking in. */
const STAND_OFF = 6
/** Floor area below which a space is a cupboard, not a room. */
const MIN_ROOM_AREA = 3
/** Label reserved for everything outside the building. */
const OUTSIDE = 0

export interface TourRoom {
  readonly id: string
  /** The middle of the most open part of the room, in plan space. */
  readonly centre: Point2D
  readonly clearance: number
  readonly area: number
}

export interface TourOpening {
  readonly id: string
  /** The rooms it joins. One id when it joins a room to the outdoors. */
  readonly rooms: readonly string[]
  readonly at: Point2D
  /** Roughly how wide the gap is, in metres. */
  readonly width: number
  /** True when one side is the outdoors — a candidate for the way in. */
  readonly exterior: boolean
}

export interface PlanGeometry {
  readonly rooms: readonly TourRoom[]
  readonly openings: readonly TourOpening[]
  /** Metres to the nearest wall at a point; 0 beyond the grid. */
  readonly clearanceAt: (point: Point2D) => number
  /** The room a point stands in, or null for a wall or the outdoors. */
  readonly roomAt: (point: Point2D) => string | null
  /** True when a point is outside the building rather than in a wall. */
  readonly isOutside: (point: Point2D) => boolean
  /**
   * A way to walk from one point to another, as few corners as possible, or
   * null when the two are not connected by anything a person fits through.
   *
   * Walked on the grid rather than worked out from the doorways, because a
   * doorway is only ever an inference and this is the thing being inferred: if
   * the cells join up you can get there, whether or not anything was recognised
   * as a door.
   */
  readonly routeThrough: (from: Point2D, to: Point2D) => Point2D[] | null
  /**
   * The shortest way out of the building from a point: where it leaves, and a
   * place to stand outside looking back at it.
   *
   * Null only when the plan has no outdoors, which means the grid is full.
   */
  readonly wayOut: (from: Point2D) => { through: Point2D; outside: Point2D } | null
}

export const EMPTY_GEOMETRY: PlanGeometry = {
  rooms: [],
  openings: [],
  clearanceAt: () => 0,
  roomAt: () => null,
  isOutside: () => true,
  routeThrough: () => null,
  wayOut: () => null,
}

interface Field {
  readonly cols: number
  readonly rows: number
  readonly originX: number
  readonly originY: number
  readonly distance: Float32Array
  readonly label: Int32Array
}

const STEPS = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const

function distanceField(segments: readonly Segment[], bounds: PlanBounds): Field {
  // Plan space throughout: x as drawn, y as drawn. Bounds carry world z = -y.
  const originX = bounds.minX - CELL
  const originY = -bounds.maxZ - CELL
  const cols = Math.max(1, Math.ceil((bounds.maxX - bounds.minX + CELL * 2) / CELL))
  const rows = Math.max(1, Math.ceil((bounds.maxZ - bounds.minZ + CELL * 2) / CELL))

  const distance = new Float32Array(cols * rows)
  for (let row = 0; row < rows; row += 1) {
    const y = originY + (row + 0.5) * CELL
    for (let col = 0; col < cols; col += 1) {
      const x = originX + (col + 0.5) * CELL
      let nearest = Infinity
      for (const segment of segments) {
        const d = distanceToSegment(x, y, segment)
        if (d < nearest) nearest = d
      }
      distance[row * cols + col] = nearest
    }
  }
  return { cols, rows, originX, originY, distance, label: new Int32Array(cols * rows).fill(-1) }
}

/**
 * How far apart the indoor/outdoor samples are taken, in grid cells.
 *
 * Coarser than the grid on purpose: being indoors is a property of a region,
 * not of a 15 cm square, and the ray casts are the expensive part.
 */
const ENCLOSURE_STEP = 4
/**
 * Directions tried, and how many must hit a wall for a point to be indoors.
 *
 * Sixteen rather than the four axis rays the spawn finder uses, because four
 * cannot tell "standing just inside a doorway" — where one direction escapes
 * through the gap — from "standing in a field". With sixteen, a doorway costs
 * one or two rays and open ground costs half of them, so a threshold sits
 * comfortably between the two.
 */
const ENCLOSURE_RAYS = 16
const ENCLOSED_MINIMUM = 13

/** How many directions out of a point run into a wall. */
function enclosedBy(x: number, y: number, segments: readonly Segment[]): number {
  let hits = 0
  for (let ray = 0; ray < ENCLOSURE_RAYS; ray += 1) {
    const angle = (ray / ENCLOSURE_RAYS) * Math.PI * 2
    if (nearestHit(x, y, Math.cos(angle), Math.sin(angle), segments) < Infinity) hits += 1
  }
  return hits
}

/**
 * Marks the outdoors: what the edge of the plan can reach without passing
 * anywhere that is surrounded by walls.
 *
 * The ray test gates the flood rather than replacing it, and that ordering is
 * the whole trick. Flooding alone holds only where every way in is a narrow
 * door — a venue's colonnades are metres wide and the outdoors walks straight
 * through them into the main hall, which then reads as a car park and sends the
 * tour off to visit the broom cupboards. Ray-testing alone misreads the thin
 * band just inside a doorway, where one direction escapes through the gap, and
 * scatters slivers of "outdoors" through the rooms.
 *
 * Together they cover each other. A doorway is enclosed enough to stop the
 * flood, however wide it is, so the outdoors stays out; and a sliver misread
 * deep inside is never reached, because the flood would have to cross the
 * doorway to get to it.
 */
function markOutdoors(field: Field, segments: readonly Segment[]): void {
  const { cols, rows, distance, label, originX, originY } = field

  const sampleCols = Math.ceil(cols / ENCLOSURE_STEP) + 1
  const sampleRows = Math.ceil(rows / ENCLOSURE_STEP) + 1
  const blocks = new Uint8Array(sampleCols * sampleRows)
  for (let sr = 0; sr < sampleRows; sr += 1) {
    const y = originY + (Math.min(sr * ENCLOSURE_STEP, rows - 1) + 0.5) * CELL
    for (let sc = 0; sc < sampleCols; sc += 1) {
      const x = originX + (Math.min(sc * ENCLOSURE_STEP, cols - 1) + 0.5) * CELL
      blocks[sr * sampleCols + sc] = enclosedBy(x, y, segments) >= ENCLOSED_MINIMUM ? 1 : 0
    }
  }

  const out = new Uint8Array(sampleCols * sampleRows)
  const queue: number[] = []
  const reach = (i: number): void => {
    if (out[i] || blocks[i]) return
    out[i] = 1
    queue.push(i)
  }
  for (let sc = 0; sc < sampleCols; sc += 1) {
    reach(sc)
    reach((sampleRows - 1) * sampleCols + sc)
  }
  for (let sr = 0; sr < sampleRows; sr += 1) {
    reach(sr * sampleCols)
    reach(sr * sampleCols + sampleCols - 1)
  }
  while (queue.length > 0) {
    const i = queue.pop() ?? 0
    const sc = i % sampleCols
    const sr = (i / sampleCols) | 0
    for (const [dc, dr] of STEPS) {
      const c = sc + dc
      const r = sr + dr
      if (c >= 0 && r >= 0 && c < sampleCols && r < sampleRows) reach(r * sampleCols + c)
    }
  }

  for (let row = 0; row < rows; row += 1) {
    const sr = Math.min(Math.round(row / ENCLOSURE_STEP), sampleRows - 1)
    for (let col = 0; col < cols; col += 1) {
      const i = row * cols + col
      if ((distance[i] ?? 0) < WALL_HALF) continue
      const sc = Math.min(Math.round(col / ENCLOSURE_STEP), sampleCols - 1)
      if (out[sr * sampleCols + sc]) label[i] = OUTSIDE
    }
  }
}

/** Labels the open middle of each room, then grows each label over the floor around it. */
function labelRooms(field: Field): number {
  const { cols, rows, distance, label } = field
  const stack: number[] = []
  let next = OUTSIDE + 1

  for (let seed = 0; seed < cols * rows; seed += 1) {
    if (label[seed] !== -1 || (distance[seed] ?? 0) < ROOM_CLEARANCE) continue
    label[seed] = next
    stack.push(seed)
    while (stack.length > 0) {
      const i = stack.pop() ?? 0
      const col = i % cols
      const row = (i / cols) | 0
      for (const [dc, dr] of STEPS) {
        const c = col + dc
        const r = row + dr
        if (c < 0 || r < 0 || c >= cols || r >= rows) continue
        const j = r * cols + c
        if (label[j] !== -1 || (distance[j] ?? 0) < ROOM_CLEARANCE) continue
        label[j] = next
        stack.push(j)
      }
    }
    next += 1
  }

  // Grow: every remaining walkable cell joins whichever label reaches it first,
  // so the doorways divide evenly between the rooms they join.
  let frontier: number[] = []
  for (let i = 0; i < cols * rows; i += 1) if (label[i] > OUTSIDE) frontier.push(i)
  while (frontier.length > 0) {
    const nextFrontier: number[] = []
    for (const i of frontier) {
      const col = i % cols
      const row = (i / cols) | 0
      const mine = label[i] ?? -1
      for (const [dc, dr] of STEPS) {
        const c = col + dc
        const r = row + dr
        if (c < 0 || r < 0 || c >= cols || r >= rows) continue
        const j = r * cols + c
        if (label[j] !== -1 || (distance[j] ?? 0) < WALL_HALF) continue
        label[j] = mine
        nextFrontier.push(j)
      }
    }
    frontier = nextFrontier
  }
  return next
}

export function buildPlanGeometry(wallPaths: readonly WallPath[], bounds: PlanBounds | null): PlanGeometry {
  if (!bounds) return EMPTY_GEOMETRY
  const segments = segmentsOf(wallPaths)
  if (segments.length === 0) return EMPTY_GEOMETRY

  const field = distanceField(segments, bounds)
  const { cols, rows, distance, label, originX, originY } = field
  markOutdoors(field, segments)
  const labelCount = labelRooms(field)

  const at = (col: number, row: number): Point2D => ({
    x: originX + (col + 0.5) * CELL,
    y: originY + (row + 0.5) * CELL,
  })

  // Peak clearance per label, then the middle of everything standing at it:
  // the single clearest cell sits at one end of a long room's ridge, not in
  // the middle of the room.
  const peak = new Float32Array(labelCount)
  const cells = new Int32Array(labelCount)
  for (let i = 0; i < cols * rows; i += 1) {
    const id = label[i] ?? -1
    if (id <= OUTSIDE) continue
    cells[id] = (cells[id] ?? 0) + 1
    if ((distance[i] ?? 0) > (peak[id] ?? 0)) peak[id] = distance[i] ?? 0
  }
  const ridge = new Array<{ x: number; y: number; n: number }>(labelCount)
  for (let i = 0; i < cols * rows; i += 1) {
    const id = label[i] ?? -1
    if (id <= OUTSIDE || (distance[i] ?? 0) < (peak[id] ?? 0) - CELL) continue
    const point = at(i % cols, (i / cols) | 0)
    const entry = ridge[id]
    if (!entry) ridge[id] = { x: point.x, y: point.y, n: 1 }
    else { entry.x += point.x; entry.y += point.y; entry.n += 1 }
  }

  const area = CELL * CELL
  const named = new Map<number, string>()
  const rooms: TourRoom[] = []
  for (let id = OUTSIDE + 1; id < labelCount; id += 1) {
    const entry = ridge[id]
    const size = (cells[id] ?? 0) * area
    if (!entry || size < MIN_ROOM_AREA) continue
    const roomId = `room-${rooms.length}`
    named.set(id, roomId)
    rooms.push({
      id: roomId,
      centre: { x: entry.x / entry.n, y: entry.y / entry.n },
      clearance: peak[id] ?? 0,
      area: size,
    })
  }

  /**
   * Seams between labels are the ways through.
   *
   * Widest point wins for the position, which is the middle of the gap rather
   * than a jamb; the count of seam cells approximates how wide the gap is.
   */
  interface Seam { at: Point2D; clearance: number; cells: number; rooms: string[]; exterior: boolean }
  const seams = new Map<string, Seam>()
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const i = row * cols + col
      const mine = label[i] ?? -1
      if (mine < OUTSIDE) continue
      for (const [dc, dr] of [[1, 0], [0, 1]] as const) {
        const c = col + dc
        const r = row + dr
        if (c >= cols || r >= rows) continue
        const theirs = label[r * cols + c] ?? -1
        if (theirs < OUTSIDE || theirs === mine) continue

        const a = named.get(Math.min(mine, theirs))
        const b = named.get(Math.max(mine, theirs))
        const exterior = mine === OUTSIDE || theirs === OUTSIDE
        const joined = [a, b].filter((name): name is string => name !== undefined)
        // A seam touching no room worth walking into is not a way anywhere.
        if (joined.length === 0 || (!exterior && joined.length < 2)) continue

        const key = `${Math.min(mine, theirs)}:${Math.max(mine, theirs)}`
        const clearance = distance[i] ?? 0
        const found = seams.get(key)
        if (!found) seams.set(key, { at: at(col, row), clearance, cells: 1, rooms: joined, exterior })
        else {
          found.cells += 1
          if (clearance > found.clearance) { found.clearance = clearance; found.at = at(col, row) }
        }
      }
    }
  }

  const openings: TourOpening[] = [...seams.values()].map((seam, index) => ({
    id: `opening-${index}`,
    rooms: seam.rooms,
    at: seam.at,
    // Twice the clearance at the middle is the gap it sits in; the seam's own
    // length is a poor measure because a seam runs along the threshold.
    width: Math.max(seam.clearance * 2, CELL),
    exterior: seam.exterior,
  }))

  const cellOf = (point: Point2D): number => {
    const col = Math.floor((point.x - originX) / CELL)
    const row = Math.floor((point.y - originY) / CELL)
    if (col < 0 || row < 0 || col >= cols || row >= rows) return -1
    return row * cols + col
  }

  const passable = (i: number): boolean => (distance[i] ?? 0) >= PASSABLE

  /** True when every cell on the straight line between two points is passable. */
  const clearLine = (a: Point2D, b: Point2D): boolean => {
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / (CELL / 2)))
    for (let step = 0; step <= steps; step += 1) {
      const t = step / steps
      const i = cellOf({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
      if (i < 0 || !passable(i)) return false
    }
    return true
  }

  /** Breadth-first from one cell, over the cells `allowed` accepts. */
  const spread = (start: number, allowed: (i: number) => boolean, done: (i: number) => boolean) => {
    const cameFrom = new Int32Array(cols * rows).fill(-1)
    const seen = new Uint8Array(cols * rows)
    const queue = [start]
    seen[start] = 1
    let head = 0
    let found = -1
    while (head < queue.length) {
      const i = queue[head]
      head += 1
      if (i === undefined) break
      if (done(i)) { found = i; break }
      const col = i % cols
      const row = (i / cols) | 0
      for (const [dc, dr] of STEPS) {
        const c = col + dc
        const r = row + dr
        if (c < 0 || r < 0 || c >= cols || r >= rows) continue
        const j = r * cols + c
        if (seen[j] === 1 || !allowed(j)) continue
        seen[j] = 1
        cameFrom[j] = i
        queue.push(j)
      }
    }
    return { found, cameFrom }
  }

  /** The cells from `start` to `end`, following the trail a spread left. */
  const trail = (start: number, end: number, cameFrom: Int32Array): Point2D[] => {
    const back: Point2D[] = []
    let i = end
    while (i !== start && i >= 0 && back.length <= cols * rows) {
      back.push(at(i % cols, (i / cols) | 0))
      i = cameFrom[i] ?? -1
    }
    back.push(at(start % cols, (start / cols) | 0))
    return back.reverse()
  }

  return {
    rooms,
    openings,
    routeThrough: (from, to) => {
      const start = cellOf(from)
      const goal = cellOf(to)
      if (start < 0 || goal < 0 || !passable(start) || !passable(goal)) return null
      if (start === goal) return []
      const { found, cameFrom } = spread(start, passable, (i) => i === goal)
      if (found < 0) return null

      // Pulled taut. A grid walk turns a right angle at every cell it steps
      // round, and all of those corners are on the inside of the turn; keeping
      // only the ones the straight line cannot skip leaves the route a person
      // would take, and leaves the smoothing something to work with.
      const cells = trail(start, found, cameFrom)
      const pulled: Point2D[] = []
      let anchor = cells[0]
      if (!anchor) return null
      for (let i = 2; i < cells.length; i += 1) {
        const here = cells[i]
        const previous = cells[i - 1]
        if (!here || !previous || clearLine(anchor, here)) continue
        pulled.push(previous)
        anchor = previous
      }
      const last = cells[cells.length - 1]
      if (last) pulled.push(last)
      return pulled
    },
    wayOut: (from) => {
      const start = cellOf(from)
      if (start < 0) return null
      // Every cell, not just the passable ones: a plan drawn without a door
      // still has to be walked into, and the shortest way out crosses the wall
      // where it is thinnest rather than wherever the route happens to end up.
      const { found, cameFrom } = spread(start, () => true, (i) => label[i] === OUTSIDE)
      if (found < 0) return null
      const through = at(found % cols, (found / cols) | 0)
      const path = trail(start, found, cameFrom)
      const before = path[Math.max(0, path.length - 2)] ?? from
      const dx = through.x - before.x
      const dy = through.y - before.y
      const away = Math.hypot(dx, dy) || 1
      // Far enough back that the building reads as a building. Short of that if
      // the plan runs out first, since beyond the grid nothing is drawn.
      let outside = through
      for (let step = STAND_OFF; step >= CELL; step -= CELL) {
        const candidate = { x: through.x + (dx / away) * step, y: through.y + (dy / away) * step }
        const i = cellOf(candidate)
        if (i >= 0 && label[i] === OUTSIDE) { outside = candidate; break }
      }
      return { through, outside }
    },
    clearanceAt: (point) => {
      const i = cellOf(point)
      return i < 0 ? 0 : (distance[i] ?? 0)
    },
    roomAt: (point) => {
      const i = cellOf(point)
      return i < 0 ? null : (named.get(label[i] ?? -1) ?? null)
    },
    isOutside: (point) => {
      const i = cellOf(point)
      return i < 0 || label[i] === OUTSIDE
    },
  }
}
