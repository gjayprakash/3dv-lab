import type { BriefWall } from '@venue/shared'
import { distanceToSegment, nearestHit } from '../spawn'

/**
 * The floor as cells: which of them are clear of walls, and which of those
 * belong to the room the furniture goes in.
 *
 * This replaces "the largest axis-aligned rectangle" as the notion of where
 * furniture may go. A real hall is not a rectangle — it has an alcove, a
 * vestibule, store rooms off one side — and a single rectangle grown from one
 * point fills a fraction of it and leaves the rest bare. The set of open cells
 * that make up one room *is* the room, whatever shape it has.
 *
 * Rooms are told apart the way a person tells them apart: by their doorways.
 * Flooding the open cells from the spawn would run straight through every
 * door and call the whole building one room. Instead the *deep* cells — a
 * room's width from any wall — are flooded first; no doorway is wide enough
 * to hold one, so each room's deep cells form their own island. The main room
 * is the island under the spawn, grown back out to its walls but never far
 * enough to pass through a door. Every other island is a side room.
 *
 * Half-metre cells: fine enough that a chair's clearance is one cell, coarse
 * enough that a 40 x 25 m hall is four thousand cells and a few hundred
 * thousand point-segment tests, well under a frame.
 */

export const CELL_SIZE = 0.5
/** A cell counts as open when no wall passes closer than this to its centre. */
export const CELL_CLEARANCE = 0.4
/**
 * A cell this far from every wall is deep inside a room. A doorway would need
 * to be wider than twice this to hold a deep cell, so deep cells never join
 * two rooms.
 */
export const ROOM_CLEARANCE = 1.2
/**
 * How far apart two floors may be and still count as joined by a doorway.
 *
 * A wall plus a clearance band either side: 0.4 + 0.2 + 0.4 is 1.0 m, and a
 * thick wall or a cell centre landing badly wants more. Kept short so that two
 * rooms meeting at an outside corner are not read as connected.
 */
const DOOR_REACH = 1.8
/**
 * How far the main room grows out from its deep cells: far enough to reach
 * the open cell in a corner (one cell diagonal beyond the deep ones), not far
 * enough to reach the first open cell on the far side of a doorway.
 */
const ROOM_REACH = ROOM_CLEARANCE + CELL_SIZE / 2
/**
 * What a room has to be before it is called one.
 *
 * These are gates on the grown room, not on the island it grew from. A plan
 * whose interior walls are short free-standing stubs has a deep cell in every
 * pocket between them, and calling each one a room carves the hall up among
 * its own furniture: a dozen pseudo-rooms each dressed as a miniature venue,
 * and no floor left in the middle for a table. A pocket fails all three of
 * these and is merged back into whichever room it opens onto.
 */
/**
 * Smaller than a 3 x 3 m space is a nook, not a room.
 *
 * Counted as floor a piece could actually stand on, which is the room less
 * the clearance band the raster keeps along each of its walls — about 4.8 m²
 * for a 3 x 3 m room, hence the number. It is the weaker of the three gates:
 * a nook wide enough to pass this is almost always too narrow to pass the
 * inscribed radius.
 */
export const MIN_ROOM_AREA_M2 = 4.5
/**
 * How much of a room's edge has to be wall.
 *
 * A real side room is mostly wall with a doorway or two in it; a pocket that
 * the dilation split off the middle of a hall is open to the floor around it.
 * Measured per boundary edge: wall on the far side counts as enclosure, open
 * floor counts against it.
 *
 * On the plans to hand this is a guard rather than the discriminator — every
 * room that should be one measures 0.94 to 1.00, because a properly walled
 * room is properly walled, and the pockets are caught on area and width
 * first. An open alcove measures 0.86. 0.75 sits below everything real and
 * above a pocket that is half floor.
 */
export const MIN_ROOM_ENCLOSURE = 0.75
/** A room has to hold a disc this big, or it is a corridor however large its area. */
export const MIN_ROOM_INSCRIBED_M = 1
/** Islands of fewer deep cells than this are noise before they are anything else. */
const MIN_ROOM_CELLS = 2
/** The eight cells around one, for grouping a doorway that steps diagonally. */
const TOUCHING: readonly (readonly [number, number])[] = [
  [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1],
]
/** Stands in for the ground outside the building in the owner map. */
const OUTSIDE = -2

export interface PlanBox {
  readonly minX: number
  readonly maxX: number
  readonly minY: number
  readonly maxY: number
}

/** A way through from one room to another, or out of the building. */
export interface Doorway {
  /** The room on the far side, or `'outside'` for the way in from the street. */
  readonly toRoomId: string
  /** Plan-space midpoint of the opening. */
  readonly x: number
  readonly y: number
  readonly widthM: number
  /** Unit vector pointing from this room out through the opening. */
  readonly nx: number
  readonly ny: number
}

/** One room: which cells are its floor, how big it is, and what it opens onto. */
export interface RoomCells {
  /** `'main'` for the room the spawn stands in; the rest by descending area. */
  readonly id: string
  /** 1 for this room's open cells. */
  readonly mask: Uint8Array
  readonly cellCount: number
  readonly bounds: PlanBox
  readonly centroid: { readonly x: number; readonly y: number }
  readonly areaM2: number
  readonly doors: readonly Doorway[]
  /** Share of its boundary that is wall; see `MIN_ROOM_ENCLOSURE`. */
  readonly enclosure: number
  /** Radius of the largest disc that fits inside it. */
  readonly inscribedM: number
}

export interface FloorCells {
  readonly size: number
  readonly cols: number
  readonly rows: number
  readonly minX: number
  readonly minY: number
  /** 1 where the cell centre is at least `CELL_CLEARANCE` from every wall. */
  readonly open: Uint8Array
  /** Every room, main first and then by descending area. */
  readonly rooms: readonly RoomCells[]
  /** @deprecated Read `rooms[0]`. Kept so one commit does not rewrite every expander. */
  readonly main: Uint8Array
  /** @deprecated Read `rooms[0].cellCount`. */
  readonly mainCount: number
  /** @deprecated Read `rooms[0].bounds`. */
  readonly mainBounds: PlanBox | null
  /** @deprecated Read `rooms.length - 1`. */
  readonly sideRooms: number
  /** What this pass decided and why, for the studio's log. */
  readonly survey: FloorSurvey
}

const NEIGHBOURS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const

/**
 * Labels the four-connected components of the cells where `mask` is set.
 * Four-connected, so a diagonal gap between two wall ends does not leak a
 * region into the next room. Reports which components reach the grid's edge:
 * an enclosed room never does, and open floor that does is outside the
 * building — the notches beside an alcove, the corners of an L.
 */
function label(
  mask: Uint8Array,
  cols: number,
  rows: number,
): { readonly id: Int32Array; readonly sizes: number[]; readonly touchesBorder: boolean[]; readonly first: number[] } {
  const id = new Int32Array(mask.length).fill(-1)
  const sizes: number[] = []
  const touchesBorder: boolean[] = []
  const first: number[] = []
  for (let start = 0; start < mask.length; start++) {
    if (mask[start] !== 1 || id[start] >= 0) continue
    const component = sizes.length
    first.push(start)
    const stack = [start]
    id[start] = component
    let size = 0
    let border = false
    while (stack.length > 0) {
      const index = stack.pop() as number
      size++
      const i = index % cols
      const j = Math.floor(index / cols)
      if (i === 0 || j === 0 || i === cols - 1 || j === rows - 1) border = true
      for (const [di, dj] of NEIGHBOURS) {
        const ni = i + di
        const nj = j + dj
        if (ni < 0 || nj < 0 || ni >= cols || nj >= rows) continue
        const next = nj * cols + ni
        if (mask[next] === 1 && id[next] < 0) {
          id[next] = component
          stack.push(next)
        }
      }
    }
    sizes.push(size)
    touchesBorder.push(border)
  }
  return { id, sizes, touchesBorder, first }
}

interface BuiltRoom {
  readonly slot: number
  readonly mask: Uint8Array
  readonly count: number
  readonly bounds: PlanBox
  readonly centroid: { readonly x: number; readonly y: number }
}

/** Distance from a point to the nearest wall; `Infinity` where there are none. */
function clearanceAt(x: number, y: number, walls: readonly BriefWall[]): number {
  let nearest = Infinity
  for (const wall of walls) {
    const d = distanceToSegment(x, y, wall)
    if (d < nearest) nearest = d
  }
  return nearest
}

/** Turns the owner map into one mask, extent and centroid per room. */
function buildRooms(
  owner: Int32Array,
  slots: number,
  cols: number,
  rows: number,
  size: number,
  minX: number,
  minY: number,
): BuiltRoom[] {
  const masks = Array.from({ length: slots }, () => new Uint8Array(cols * rows))
  const counts = new Array<number>(slots).fill(0)
  const sumX = new Array<number>(slots).fill(0)
  const sumY = new Array<number>(slots).fill(0)
  const minI = new Array<number>(slots).fill(cols)
  const maxI = new Array<number>(slots).fill(-1)
  const minJ = new Array<number>(slots).fill(rows)
  const maxJ = new Array<number>(slots).fill(-1)
  for (let index = 0; index < owner.length; index++) {
    const slot = owner[index] as number
    if (slot < 0 || slot >= slots) continue
    const i = index % cols
    const j = Math.floor(index / cols)
    ;(masks[slot] as Uint8Array)[index] = 1
    counts[slot] = (counts[slot] as number) + 1
    sumX[slot] = (sumX[slot] as number) + minX + (i + 0.5) * size
    sumY[slot] = (sumY[slot] as number) + minY + (j + 0.5) * size
    if (i < (minI[slot] as number)) minI[slot] = i
    if (i > (maxI[slot] as number)) maxI[slot] = i
    if (j < (minJ[slot] as number)) minJ[slot] = j
    if (j > (maxJ[slot] as number)) maxJ[slot] = j
  }
  const out: BuiltRoom[] = []
  for (let slot = 0; slot < slots; slot++) {
    const count = counts[slot] as number
    out.push({
      slot,
      mask: masks[slot] as Uint8Array,
      count,
      bounds: {
        minX: minX + (minI[slot] as number) * size,
        maxX: minX + ((maxI[slot] as number) + 1) * size,
        minY: minY + (minJ[slot] as number) * size,
        maxY: minY + ((maxJ[slot] as number) + 1) * size,
      },
      centroid: count > 0
        ? { x: (sumX[slot] as number) / count, y: (sumY[slot] as number) / count }
        : { x: minX, y: minY },
    })
  }
  return out
}

/** A slot the gates turned down, and where its floor went. */
interface RoomRejection {
  readonly area: number
  readonly enclosure: number
  readonly inscribedM: number
  readonly mergedInto: number
}

/** What one pass decided, for the log. */
export interface FloorSurvey {
  readonly rooms: readonly {
    readonly id: string
    readonly areaM2: number
    readonly enclosure: number
    readonly inscribedM: number
    readonly doors: number
  }[]
  readonly rejected: readonly {
    readonly areaM2: number
    readonly enclosure: number
    readonly inscribedM: number
    readonly mergedInto: string
  }[]
  /** Deep-cell islands the pass started from, before the gates. */
  readonly islands: number
}

/** What a grown room measures, and whether that is enough to be a room. */
export interface RoomMetrics {
  readonly areaM2: number
  /** Share of the room's boundary that is wall rather than more floor. */
  readonly enclosure: number
  /** Radius of the largest disc that fits inside it, in metres. */
  readonly inscribedM: number
}

/**
 * How enclosed a room is, and how big a disc fits in it.
 *
 * Enclosure is counted per boundary edge rather than per cell, so a long
 * stretch of wall counts for more than a corner does. The inscribed radius
 * comes off a chamfer distance transform of the mask — two passes, exact
 * enough at a half-metre grid to tell a room from a corridor.
 */
export function roomMetrics(
  mask: Uint8Array,
  open: Uint8Array,
  cols: number,
  rows: number,
  size: number,
): RoomMetrics {
  let walled = 0
  let spilling = 0
  for (let index = 0; index < mask.length; index++) {
    if (mask[index] !== 1) continue
    const i = index % cols
    const j = Math.floor(index / cols)
    for (const [di, dj] of NEIGHBOURS) {
      const ni = i + di
      const nj = j + dj
      // Off the grid is the street: not this room's wall, and not its floor.
      if (ni < 0 || nj < 0 || ni >= cols || nj >= rows) {
        spilling += 1
        continue
      }
      const next = nj * cols + ni
      if (mask[next] === 1) continue
      if (open[next] === 1) spilling += 1
      else walled += 1
    }
  }
  const edges = walled + spilling

  // Chamfer distance from outside the mask, inwards.
  const far = cols + rows
  const distance = new Float64Array(mask.length)
  for (let index = 0; index < mask.length; index++) distance[index] = mask[index] === 1 ? far : 0
  const step = (index: number, from: number, cost: number): void => {
    const value = (distance[from] as number) + cost
    if (value < (distance[index] as number)) distance[index] = value
  }
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const index = j * cols + i
      if (mask[index] !== 1) continue
      if (i > 0) step(index, index - 1, 1)
      if (j > 0) step(index, index - cols, 1)
      if (i > 0 && j > 0) step(index, index - cols - 1, Math.SQRT2)
      if (i < cols - 1 && j > 0) step(index, index - cols + 1, Math.SQRT2)
    }
  }
  let deepest = 0
  for (let j = rows - 1; j >= 0; j--) {
    for (let i = cols - 1; i >= 0; i--) {
      const index = j * cols + i
      if (mask[index] !== 1) continue
      if (i < cols - 1) step(index, index + 1, 1)
      if (j < rows - 1) step(index, index + cols, 1)
      if (i < cols - 1 && j < rows - 1) step(index, index + cols + 1, Math.SQRT2)
      if (i > 0 && j < rows - 1) step(index, index + cols - 1, Math.SQRT2)
      if ((distance[index] as number) > deepest) deepest = distance[index] as number
    }
  }

  let count = 0
  for (let index = 0; index < mask.length; index++) if (mask[index] === 1) count += 1
  return {
    areaM2: count * size * size,
    enclosure: edges > 0 ? walled / edges : 0,
    // The transform counts the step onto the first cell in, so the disc's
    // radius is half a cell less than the distance to the edge suggests.
    inscribedM: Math.max(0, deepest - 0.5) * size,
  }
}

/** One mask per slot, for measuring them all without rebuilding the rooms. */
function maskPerSlot(owner: Int32Array, slots: number, cols: number, rows: number): Uint8Array[] {
  const masks = Array.from({ length: Math.max(1, slots) }, () => new Uint8Array(cols * rows))
  for (let index = 0; index < owner.length; index++) {
    const slot = owner[index] as number
    if (slot >= 0 && slot < slots) (masks[slot] as Uint8Array)[index] = 1
  }
  return masks
}

/**
 * Gives every open cell inside the building to the nearest room.
 *
 * The dilation only reaches a room's depth out from its deep cells, so a hall
 * wider than that keeps floor no room owns — floor the expanders then read as
 * not this room's, which is one of the ways a hall ends up with nowhere to
 * put a table. Outdoor ground is left alone: a region with no room in it
 * stays unowned, and that is what the doorway pass reads as the way out.
 */
function fillUnowned(
  owner: Int32Array,
  open: Uint8Array,
  regionOf: Int32Array,
  cols: number,
  rows: number,
): void {
  const queue: number[] = []
  for (let index = 0; index < owner.length; index++) if ((owner[index] as number) >= 0) queue.push(index)
  const rooms = new Set<number>()
  for (const index of queue) rooms.add(regionOf[index] as number)
  for (let head = 0; head < queue.length; head++) {
    const index = queue[head] as number
    const i = index % cols
    const j = Math.floor(index / cols)
    for (const [di, dj] of NEIGHBOURS) {
      const ni = i + di
      const nj = j + dj
      if (ni < 0 || nj < 0 || ni >= cols || nj >= rows) continue
      const next = nj * cols + ni
      if (open[next] !== 1 || (owner[next] as number) >= 0) continue
      if (!rooms.has(regionOf[next] as number)) continue
      owner[next] = owner[index] as number
      queue.push(next)
    }
  }
}

/** Does this stand as a room on its own? */
function isRoom(metrics: RoomMetrics): boolean {
  return (
    metrics.areaM2 >= MIN_ROOM_AREA_M2 &&
    metrics.enclosure >= MIN_ROOM_ENCLOSURE &&
    metrics.inscribedM >= MIN_ROOM_INSCRIBED_M
  )
}

/** Which other room a slot shares the most edge with; -1 when it touches none. */
function bestNeighbour(owner: Int32Array, slot: number, cols: number, rows: number): number {
  const shared = new Map<number, number>()
  for (let index = 0; index < owner.length; index++) {
    if (owner[index] !== slot) continue
    const i = index % cols
    const j = Math.floor(index / cols)
    for (const [di, dj] of NEIGHBOURS) {
      const ni = i + di
      const nj = j + dj
      if (ni < 0 || nj < 0 || ni >= cols || nj >= rows) continue
      const other = owner[nj * cols + ni] as number
      if (other < 0 || other === slot) continue
      shared.set(other, (shared.get(other) ?? 0) + 1)
    }
  }
  let best = -1
  let most = 0
  for (const [other, edges] of [...shared].sort((a, b) => a[0] - b[0])) {
    if (edges > most) {
      most = edges
      best = other
    }
  }
  return best
}

/**
 * Where one room opens onto the next, and where the building opens onto the
 * street.
 *
 * Every open cell belongs to some room once the dilation has run, so two
 * rooms meet exactly along their thresholds: a doorway is a run of cells on
 * one side of the join. Open floor no room reached is ground outside the
 * building — it is what the dilation could not claim and what touches the
 * edge of the plan — and a room that borders it, or that runs off the edge of
 * the plan itself, has a way out.
 *
 * Reading the join rather than the gap is what makes a 0.9 m door and a 3 m
 * archway both come out right: the gap itself may be claimed entirely by the
 * room on one side, but the join is always there and is always the width of
 * the opening.
 */
function findDoorways(
  open: Uint8Array,
  owner: Int32Array,
  built: readonly BuiltRoom[],
  idOf: ReadonlyMap<number, string>,
  walls: readonly BriefWall[],
  cols: number,
  rows: number,
  size: number,
  minX: number,
  minY: number,
): Map<number, Doorway[]> {
  const out = new Map<number, Doorway[]>()
  for (const room of built) out.set(room.slot, [])
  if (built.length === 0) return out

  // Outdoor ground: open floor the rooms did not claim, reaching the edge.
  const spare = new Uint8Array(open.length)
  for (let index = 0; index < open.length; index++) {
    if (open[index] === 1 && (owner[index] as number) < 0) spare[index] = 1
  }
  const patches = label(spare, cols, rows)
  const side = new Int32Array(owner)
  for (let index = 0; index < spare.length; index++) {
    const patch = patches.id[index] as number
    if (patch >= 0 && patches.touchesBorder[patch]) side[index] = OUTSIDE
  }

  // One contact per pair of neighbouring cells that belong to different
  // places, recorded on the room's side and keyed by what is on the other.
  const contacts = new Map<string, number[]>()
  const record = (key: string, index: number): void => {
    const list = contacts.get(key)
    if (list) list.push(index)
    else contacts.set(key, [index])
  }
  for (let index = 0; index < side.length; index++) {
    const mine = side[index] as number
    if (mine < 0) continue
    const i = index % cols
    const j = Math.floor(index / cols)
    for (const [di, dj] of NEIGHBOURS) {
      const ni = i + di
      const nj = j + dj
      // Off the edge of the plan is the street, with no wall in between.
      const theirs = ni < 0 || nj < 0 || ni >= cols || nj >= rows ? OUTSIDE : (side[nj * cols + ni] as number)
      if (theirs === mine || theirs === -1) continue
      record(`${mine}:${theirs}`, index)
    }
  }

  // A door narrower than twice the clearance band leaves no open cell inside
  // it, so the two floors never touch and the loop above sees nothing: a 0.9 m
  // door less 0.4 m of clearance each side is 0.1 m of qualifying floor, and no
  // cell centre lands in it. Ordinary house plans came out as sealed boxes —
  // every room `enclosure: 1.00`, no way in, so no entrance and no walkway was
  // ever laid, and the stylist was shown a venue nobody could walk through.
  //
  // Two floors that are close with no wall between them are joined, whatever
  // the raster says about adjacency. The wall is what separates rooms; the
  // clearance band is our own margin and must not invent a partition.
  const reach = Math.ceil(DOOR_REACH / size)
  for (let index = 0; index < side.length; index++) {
    const mine = side[index] as number
    if (mine < 0 || mine === OUTSIDE) continue
    const i = index % cols
    const j = Math.floor(index / cols)
    // Only cells on the edge of their own floor can see into another room.
    let edge = false
    for (const [di, dj] of NEIGHBOURS) {
      const ni = i + di
      const nj = j + dj
      if (ni < 0 || nj < 0 || ni >= cols || nj >= rows || (side[nj * cols + ni] as number) !== mine) {
        edge = true
        break
      }
    }
    if (!edge) continue
    const ax = minX + (i + 0.5) * size
    const ay = minY + (j + 0.5) * size
    for (let dj = -reach; dj <= reach; dj++) {
      for (let di = -reach; di <= reach; di++) {
        const ni = i + di
        const nj = j + dj
        if (ni < 0 || nj < 0 || ni >= cols || nj >= rows) continue
        const theirs = side[nj * cols + ni] as number
        if (theirs === mine || theirs < 0) continue
        const bx = minX + (ni + 0.5) * size
        const by = minY + (nj + 0.5) * size
        const span = Math.hypot(bx - ax, by - ay)
        if (span <= 0 || span > DOOR_REACH) continue
        if (nearestHit(ax, ay, (bx - ax) / span, (by - ay) / span, walls) < span) continue
        // The cell halfway across, not this one: the opening is in the gap
        // between the two floors, and the room-side cell stands a clearance
        // band back from it. Recording the near cell put the doorway — and
        // everything anchored to it — well inside the room.
        const mi = Math.min(cols - 1, Math.max(0, Math.round((i + ni) / 2)))
        const mj = Math.min(rows - 1, Math.max(0, Math.round((j + nj) / 2)))
        record(`${mine}:${theirs}`, mj * cols + mi)
        // One join per cell: a wide arch is many cells, and `runsOf` groups
        // them back into the one opening they are.
        dj = reach
        break
      }
    }
  }

  for (const [key, cellsTouching] of contacts) {
    const [slot, other] = key.split(':').map(Number) as [number, number]
    const toRoomId = other === OUTSIDE ? 'outside' : idOf.get(other)
    if (toRoomId === undefined) continue
    const centroid = built.find((room) => room.slot === slot)?.centroid
    // One opening per unbroken run of contact: two doors into the same room
    // are two doors.
    for (const run of runsOf(cellsTouching, cols, rows)) {
      let sx = 0
      let sy = 0
      let widest = 0
      for (const index of run) {
        const cx = minX + ((index % cols) + 0.5) * size
        const cy = minY + (Math.floor(index / cols) + 0.5) * size
        sx += cx
        sy += cy
        widest = Math.max(widest, clearanceAt(cx, cy, walls))
      }
      const x = sx / run.length
      const y = sy / run.length
      // How much floor the opening lets through, at its widest point: the
      // clearance is half the passage, and the passage is the door. Counting
      // cells across the join cannot do it — half a metre of raster reads a
      // 1.2 m door and a 2 m one as the same two cells, and which door is
      // widest is the whole use of the number.
      const widthM = 2 * Math.max(widest, widestNear(x, y, size, walls))
      const dx = x - (centroid?.x ?? x)
      const dy = y - (centroid?.y ?? y)
      const span = Math.hypot(dx, dy) || 1
      out.get(slot)?.push({ toRoomId, x, y, widthM, nx: dx / span, ny: dy / span })
    }
  }

  for (const list of out.values()) {
    list.sort((a, b) => b.widthM - a.widthM || a.toRoomId.localeCompare(b.toRoomId) || a.x - b.x || a.y - b.y)
  }
  return out
}

/**
 * The widest point of an opening, looked for around where the cells put it.
 *
 * Clearance at one cell centre is a half-metre estimate of where the opening
 * is, and a door is often narrower than that: quantised half a cell off the
 * middle of a 1.2 m gap, the nearest wall is the jamb beside you rather than
 * the one across from you, and the door measures 0.9 m. Sampling a small cross
 * at a tenth of a metre finds the middle the raster rounded away.
 */
function widestNear(x: number, y: number, size: number, walls: readonly BriefWall[]): number {
  let best = 0
  for (let dx = -size; dx <= size; dx += 0.1) {
    for (let dy = -size; dy <= size; dy += 0.1) {
      best = Math.max(best, clearanceAt(x + dx, y + dy, walls))
    }
  }
  return best
}

/**
 * Splits contact cells into openings, one per unbroken stretch.
 *
 * Eight-connected, unlike the region labelling: the boundary between two
 * rooms steps diagonally wherever the contest between their floors curves,
 * and a staircase is still one doorway.
 */
function runsOf(cells: readonly number[], cols: number, rows: number): number[][] {
  const members = new Set(cells)
  const seen = new Set<number>()
  const out: number[][] = []
  for (const start of [...members].sort((a, b) => a - b)) {
    if (seen.has(start)) continue
    const run: number[] = []
    const stack = [start]
    seen.add(start)
    while (stack.length > 0) {
      const index = stack.pop() as number
      run.push(index)
      const i = index % cols
      const j = Math.floor(index / cols)
      for (const [di, dj] of TOUCHING) {
        const ni = i + di
        const nj = j + dj
        if (ni < 0 || nj < 0 || ni >= cols || nj >= rows) continue
        const next = nj * cols + ni
        if (members.has(next) && !seen.has(next)) {
          seen.add(next)
          stack.push(next)
        }
      }
    }
    out.push(run)
  }
  return out
}

export function rasterizeFloor(
  walls: readonly BriefWall[],
  bounds: PlanBox,
  spawnX: number,
  spawnY: number,
): FloorCells {
  const size = CELL_SIZE
  const cols = Math.max(1, Math.ceil((bounds.maxX - bounds.minX) / size))
  const rows = Math.max(1, Math.ceil((bounds.maxY - bounds.minY) / size))
  const open = new Uint8Array(cols * rows)
  const deep = new Uint8Array(cols * rows)

  // Whether a cell is deep enough to seed a room is asked of its corners as
  // well as its middle, because a room is only as deep as its deepest point
  // and on a half-metre grid that point can fall between two cell centres: a
  // 2.8 m room is 1.4 m clear down its middle, but sampled 0.25 m off that
  // line it reads 1.15 m and the room vanishes. The corners put a sample on
  // the line. They cannot invent a room out of a doorway — no point in a gap
  // stands 1.2 m clear until the gap is 2.4 m across, which is an archway,
  // and two halls joined by an archway are one room.
  const stride = cols + 1
  const wide = new Uint8Array(stride * (rows + 1))
  for (let j = 0; j <= rows; j++) {
    const y = bounds.minY + j * size
    for (let i = 0; i <= cols; i++) {
      const x = bounds.minX + i * size
      let nearest = Infinity
      for (const wall of walls) {
        const d = distanceToSegment(x, y, wall)
        if (d < nearest) nearest = d
        if (nearest < ROOM_CLEARANCE) break
      }
      if (nearest >= ROOM_CLEARANCE) wide[j * stride + i] = 1
    }
  }

  for (let j = 0; j < rows; j++) {
    const y = bounds.minY + (j + 0.5) * size
    for (let i = 0; i < cols; i++) {
      const x = bounds.minX + (i + 0.5) * size
      let nearest = Infinity
      for (const wall of walls) {
        const d = distanceToSegment(x, y, wall)
        if (d < nearest) nearest = d
        if (nearest < CELL_CLEARANCE) break
      }
      if (nearest >= CELL_CLEARANCE) open[j * cols + i] = 1
      const corner =
        wide[j * stride + i] === 1 ||
        wide[j * stride + i + 1] === 1 ||
        wide[(j + 1) * stride + i] === 1 ||
        wide[(j + 1) * stride + i + 1] === 1
      if (nearest >= ROOM_CLEARANCE || corner) deep[j * cols + i] = 1
    }
  }

  const regions = label(open, cols, rows)
  const rooms = label(deep, cols, rows)

  // The room under the spawn; failing that, the biggest room the spawn can
  // walk to; failing that, the biggest room there is.
  const si = Math.min(cols - 1, Math.max(0, Math.floor((spawnX - bounds.minX) / size)))
  const sj = Math.min(rows - 1, Math.max(0, Math.floor((spawnY - bounds.minY) / size)))
  const spawnIndex = sj * cols + si
  const spawnRegion = regions.id[spawnIndex] as number
  const regionOfRoom = (room: number): number => {
    const cell = rooms.id.indexOf(room)
    return cell >= 0 ? (regions.id[cell] as number) : -1
  }
  let mainRoom = deep[spawnIndex] === 1 ? (rooms.id[spawnIndex] as number) : -1
  if (mainRoom < 0) {
    const pick = (accept: (room: number) => boolean): number => {
      let best = -1
      rooms.sizes.forEach((count, room) => {
        if (accept(room) && (best < 0 || count > (rooms.sizes[best] as number))) best = room
      })
      return best
    }
    mainRoom = spawnRegion >= 0 ? pick((room) => regionOfRoom(room) === spawnRegion) : -1
    if (mainRoom < 0) mainRoom = pick(() => true)
  }

  // Every island worth calling a room: the spawn's first, then the rest by
  // size. An island whose open floor reaches the grid's edge is outside the
  // building, not a room.
  const order: number[] = []
  if (mainRoom >= 0) order.push(mainRoom)
  const others: number[] = []
  rooms.sizes.forEach((count, island) => {
    if (island === mainRoom || count < MIN_ROOM_CELLS) return
    if (regions.touchesBorder[regionOfRoom(island)]) return
    others.push(island)
  })
  others.sort((a, b) => (rooms.sizes[b] as number) - (rooms.sizes[a] as number) || a - b)
  order.push(...others)

  // Grow every room out from its deep cells at once, each cell going to the
  // room whose floor is actually nearest. One room dilated at a time would let
  // whichever went first take the cells in a shared doorway; contesting them
  // by distance puts the threshold where it belongs, and ties break on room
  // order so the same plan always labels the same way.
  const owner = new Int32Array(cols * rows).fill(-1)
  const nearest2 = new Float64Array(cols * rows).fill(Infinity)
  const reach = Math.ceil(ROOM_REACH / size)
  const reach2 = ROOM_REACH * ROOM_REACH
  for (const [slot, island] of order.entries()) {
    const region = regionOfRoom(island)
    for (let index = 0; index < deep.length; index++) {
      if (rooms.id[index] !== island) continue
      const i = index % cols
      const j = Math.floor(index / cols)
      for (let dj = -reach; dj <= reach; dj++) {
        for (let di = -reach; di <= reach; di++) {
          const d2 = (di * size) ** 2 + (dj * size) ** 2
          if (d2 > reach2) continue
          const ni = i + di
          const nj = j + dj
          if (ni < 0 || nj < 0 || ni >= cols || nj >= rows) continue
          const next = nj * cols + ni
          if (open[next] !== 1 || regions.id[next] !== region) continue
          if (d2 < (nearest2[next] as number)) {
            nearest2[next] = d2
            owner[next] = slot
          }
        }
      }
    }
  }

  // Nowhere is a room's depth from a wall — a tiny or corridor-like plan. The
  // floor the spawn stands on is the best there is.
  if (order.length === 0 && spawnRegion >= 0) {
    for (let index = 0; index < open.length; index++) if (regions.id[index] === spawnRegion) owner[index] = 0
  }
  const slots = order.length > 0 ? order.length : spawnRegion >= 0 ? 1 : 0

  // Floor no deep cell could reach is still this room's floor. Without this
  // the hall loses whatever lies more than a room's depth from its middle —
  // exactly the floor a table would have stood on.
  fillUnowned(owner, open, regions.id, cols, rows)

  // Now the gates. A slot that is not a room merges into whichever room it
  // opens onto most, and the measuring starts again: absorbing a pocket can
  // be what carries its neighbour over the line.
  const rejected: RoomRejection[] = []
  const merged = new Map<number, number>()
  for (;;) {
    const masks = maskPerSlot(owner, slots, cols, rows)
    let worst = -1
    let worstArea = Infinity
    let worstMetrics: RoomMetrics | null = null
    // Slot 0 is the room the spawn stands in and is never demoted; there has
    // to be somewhere to stand.
    for (let slot = 1; slot < slots; slot++) {
      const mask = masks[slot] as Uint8Array
      const metrics = roomMetrics(mask, open, cols, rows, size)
      if (metrics.areaM2 === 0 || isRoom(metrics)) continue
      if (metrics.areaM2 < worstArea) {
        worstArea = metrics.areaM2
        worst = slot
        worstMetrics = metrics
      }
    }
    if (worst < 0 || !worstMetrics) break
    const into = bestNeighbour(owner, worst, cols, rows)
    for (let index = 0; index < owner.length; index++) {
      if (owner[index] === worst) owner[index] = into
    }
    merged.set(worst, into)
    rejected.push({ area: worstMetrics.areaM2, enclosure: worstMetrics.enclosure, inscribedM: worstMetrics.inscribedM, mergedInto: into })
  }
  // A slot with no room beside it to merge into leaves its floor ownerless;
  // the same pass that gave the hall its outer floor gives that back too,
  // rather than losing a corridor's worth of it.
  fillUnowned(owner, open, regions.id, cols, rows)

  const built = buildRooms(owner, slots, cols, rows, size, bounds.minX, bounds.minY)
  // Main keeps its id; the rest are numbered by how big they turned out. A
  // slot that was merged away has no cells left and is not a room.
  const rest = built.slice(1).filter((room) => room.count > 0).sort((a, b) => b.count - a.count || a.slot - b.slot)
  const ordered = [...built.slice(0, 1), ...rest]
  const idOf = new Map<number, string>()
  ordered.forEach((room, at) => idOf.set(room.slot, at === 0 ? 'main' : `room-${at}`))

  const doors = findDoorways(open, owner, ordered, idOf, walls, cols, rows, size, bounds.minX, bounds.minY)
  const roomList: RoomCells[] = ordered.map((room) => {
    const metrics = roomMetrics(room.mask, open, cols, rows, size)
    return {
      id: idOf.get(room.slot) as string,
      mask: room.mask,
      cellCount: room.count,
      bounds: room.bounds,
      centroid: room.centroid,
      areaM2: room.count * size * size,
      doors: doors.get(room.slot) ?? [],
      enclosure: metrics.enclosure,
      inscribedM: metrics.inscribedM,
    }
  })
  // What the pass decided, for the studio's log and for judging a bad render.
  const survey: FloorSurvey = {
    rooms: roomList.map((room) => ({
      id: room.id,
      areaM2: Math.round(room.areaM2 * 10) / 10,
      enclosure: Math.round(room.enclosure * 100) / 100,
      inscribedM: Math.round(room.inscribedM * 10) / 10,
      doors: room.doors.length,
    })),
    rejected: rejected.map((entry) => ({
      areaM2: Math.round(entry.area * 10) / 10,
      enclosure: Math.round(entry.enclosure * 100) / 100,
      inscribedM: Math.round(entry.inscribedM * 10) / 10,
      mergedInto: idOf.get(entry.mergedInto) ?? 'nothing',
    })),
    islands: order.length,
  }
  void merged

  const first = roomList[0]
  const main = first ? first.mask : new Uint8Array(cols * rows)
  const mainCount = first ? first.cellCount : 0
  const mainBounds = first ? first.bounds : null
  const sideRooms = Math.max(0, roomList.length - 1)

  return { size, cols, rows, minX: bounds.minX, minY: bounds.minY, open, rooms: roomList, main, mainCount, mainBounds, sideRooms, survey }
}

/** Index of the cell containing a point, or -1 outside the grid. */
export function cellAt(cells: FloorCells, x: number, y: number): number {
  const i = Math.floor((x - cells.minX) / cells.size)
  const j = Math.floor((y - cells.minY) / cells.size)
  if (i < 0 || j < 0 || i >= cells.cols || j >= cells.rows) return -1
  return j * cells.cols + i
}

/** Plan-space centre of a cell. */
export function cellCentre(cells: FloorCells, index: number): { x: number; y: number } {
  return {
    x: cells.minX + ((index % cells.cols) + 0.5) * cells.size,
    y: cells.minY + (Math.floor(index / cells.cols) + 0.5) * cells.size,
  }
}

export function isMain(cells: FloorCells, x: number, y: number): boolean {
  const index = cellAt(cells, x, y)
  return index >= 0 && cells.main[index] === 1
}

/**
 * Whether every cell within `radius` of a point is main-room floor and not in
 * `blocked`. This is how a piece asks "do I fit here": a table with its ring
 * of chairs is a disc, and the disc must lie wholly on floor nobody else has
 * claimed.
 */
export function discIsFree(
  cells: FloorCells,
  blocked: Uint8Array | null,
  x: number,
  y: number,
  radius: number,
): boolean {
  const r2 = radius * radius
  const iMin = Math.floor((x - radius - cells.minX) / cells.size)
  const iMax = Math.floor((x + radius - cells.minX) / cells.size)
  const jMin = Math.floor((y - radius - cells.minY) / cells.size)
  const jMax = Math.floor((y + radius - cells.minY) / cells.size)
  for (let j = jMin; j <= jMax; j++) {
    for (let i = iMin; i <= iMax; i++) {
      if (i < 0 || j < 0 || i >= cells.cols || j >= cells.rows) return false
      const cx = cells.minX + (i + 0.5) * cells.size
      const cy = cells.minY + (j + 0.5) * cells.size
      if ((cx - x) ** 2 + (cy - y) ** 2 > r2) continue
      const index = j * cells.cols + i
      if (cells.main[index] !== 1) return false
      if (blocked && blocked[index] === 1) return false
    }
  }
  return true
}

/** Marks every cell whose centre lies within `radius` of a point. */
export function blockDisc(cells: FloorCells, blocked: Uint8Array, x: number, y: number, radius: number): void {
  const r2 = radius * radius
  const iMin = Math.max(0, Math.floor((x - radius - cells.minX) / cells.size))
  const iMax = Math.min(cells.cols - 1, Math.floor((x + radius - cells.minX) / cells.size))
  const jMin = Math.max(0, Math.floor((y - radius - cells.minY) / cells.size))
  const jMax = Math.min(cells.rows - 1, Math.floor((y + radius - cells.minY) / cells.size))
  for (let j = jMin; j <= jMax; j++) {
    for (let i = iMin; i <= iMax; i++) {
      const cx = cells.minX + (i + 0.5) * cells.size
      const cy = cells.minY + (j + 0.5) * cells.size
      if ((cx - x) ** 2 + (cy - y) ** 2 <= r2) blocked[j * cells.cols + i] = 1
    }
  }
}

/**
 * Marks every cell whose centre falls inside a rectangle given in an
 * arbitrary frame: `origin` plus `forward` and `across` unit vectors, with
 * forward and across ranges. The stage apron, the aisle and the dance floor
 * are all rectangles in the focal wall's frame, not the plan's axes.
 */
export function blockFrameRect(
  cells: FloorCells,
  blocked: Uint8Array,
  origin: { x: number; y: number },
  forward: { x: number; y: number },
  across: { x: number; y: number },
  forwardMin: number,
  forwardMax: number,
  acrossMin: number,
  acrossMax: number,
): void {
  for (let index = 0; index < blocked.length; index++) {
    if (cells.main[index] !== 1) continue
    const centre = cellCentre(cells, index)
    const dx = centre.x - origin.x
    const dy = centre.y - origin.y
    const f = dx * forward.x + dy * forward.y
    const a = dx * across.x + dy * across.y
    if (f >= forwardMin && f <= forwardMax && a >= acrossMin && a <= acrossMax) blocked[index] = 1
  }
}

/**
 * The same floor seen as one room's.
 *
 * Every placer asks `isMain`, `discIsFree` and `blockFrameRect` whether a cell
 * is floor it may use, and each of those reads `main`. Handing them a view
 * whose `main` is the side room's mask is what lets one set of placers dress
 * any room, rather than each of them learning to take a room as an argument.
 */
export function roomView(cells: FloorCells, room: RoomCells): FloorCells {
  return {
    size: cells.size,
    cols: cells.cols,
    rows: cells.rows,
    minX: cells.minX,
    minY: cells.minY,
    open: cells.open,
    rooms: cells.rooms,
    survey: cells.survey,
    main: room.mask,
    mainCount: room.cellCount,
    mainBounds: room.cellCount > 0 ? room.bounds : null,
    sideRooms: Math.max(0, cells.rooms.length - 1),
  }
}

/** The room a point stands in, or null for a wall, a doorway or the outdoors. */
export function roomAt(cells: FloorCells, x: number, y: number): RoomCells | null {
  const index = cellAt(cells, x, y)
  if (index < 0) return null
  for (const room of cells.rooms) if (room.mask[index] === 1) return room
  return null
}
