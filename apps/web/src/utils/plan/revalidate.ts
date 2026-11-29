import type { DecorCatalogueEntry, PlacedDecor, WallPath } from '@venue/shared'
import { discIsFree, rasterizeFloor, roomAt } from '../decorate/floor'
import type { FloorCells } from '../decorate/floor'
import { validatePlacement } from '../decorate/validate'
import { findSpawn, wallsOf } from '../spawn'
import { planBounds } from '../wallGeometry'

/**
 * What moving a wall did to everything standing in the room.
 *
 * Geometry is the bottom of the stack: the room graph, the decoration plan,
 * the spawn point and every placed piece are all derived from it. Change a
 * wall and the derived things do not follow — a chair does not step aside for
 * a partition drawn through it.
 *
 * This module reports and never repairs. Nothing here mutates a scene, moves
 * a piece or deletes one; it answers "what is wrong now" and offers a place
 * each piece could go. Deciding is the editor's job, and the decision is the
 * user's: a sweetheart table that quietly teleports is worse than one you are
 * told about.
 */

/** One placed piece that the new geometry has a problem with. */
export interface GeometryConflict {
  /** The placed item's instance id, not its catalogue id. */
  readonly decorId: string
  /** For the UI, so a conflict reads as "Sweetheart Table" and not a uuid. */
  readonly name: string
  readonly reason: 'inside-wall' | 'outside-room' | 'overlaps-opening' | 'floating'
  readonly position: readonly [number, number, number]
  /** Nearest spot the piece would fit, when there is one — offered, never applied. */
  readonly suggestion: readonly [number, number, number] | null
}

export interface RevalidationResult {
  readonly conflicts: readonly GeometryConflict[]
  readonly roomsBefore: number
  readonly roomsAfter: number
  /** True when the entrance moved or went, so Walk mode starts somewhere else. */
  readonly spawnChanged: boolean
}

/** How far out to look for somewhere a displaced piece would fit. */
const SEARCH_REACH_M = 6
/** Steps of the spiral, in metres. Half the raster's cell, so nothing is stepped over. */
const SEARCH_STEP_M = 0.25
/** Two spawns further apart than this are a different spawn. */
const SPAWN_MOVED_M = 0.3

function rasterOf(paths: readonly WallPath[], at: { x: number; y: number }): FloorCells | null {
  const bounds = planBounds(paths)
  if (!bounds) return null
  return rasterizeFloor(
    wallsOf(paths),
    { minX: bounds.minX, maxX: bounds.maxX, minY: -bounds.maxZ, maxY: -bounds.minZ },
    at.x,
    at.y,
  )
}

/**
 * The nearest point the piece would stand clear on, searched outwards.
 *
 * A square spiral rather than a ring so the answer is the same every time,
 * and the same `discIsFree` the expanders use so a suggestion the editor
 * accepts is a position the expander would itself have chosen.
 */
function nearestFree(
  cells: FloorCells,
  x: number,
  y: number,
  radius: number,
  /** True when standing still is not an answer, because this spot is the problem. */
  mustMove: boolean,
): { x: number; y: number } | null {
  if (!mustMove && discIsFree(cells, null, x, y, radius)) return { x, y }
  for (let reach = SEARCH_STEP_M; reach <= SEARCH_REACH_M; reach += SEARCH_STEP_M) {
    const steps = Math.max(8, Math.round((2 * Math.PI * reach) / SEARCH_STEP_M))
    for (let step = 0; step < steps; step++) {
      const angle = (step / steps) * Math.PI * 2
      const px = x + Math.cos(angle) * reach
      const py = y + Math.sin(angle) * reach
      if (discIsFree(cells, null, px, py, radius)) return { x: px, y: py }
    }
  }
  return null
}

/**
 * Whether a piece hangs off the edge of the floor it is standing on.
 *
 * Its own footprint, sampled at the corners — not a clearance disc. A disc is
 * what the expander uses to choose somewhere to *put* a piece, and it wants
 * room all round; a piece already standing with its back to a wall has no such
 * room and is perfectly valid. Testing it with a disc reported twenty-seven
 * false conflicts on a dressed hall, every one of them a stage or a floral
 * arch doing exactly what it should.
 */
function overhangs(cells: FloorCells, x: number, y: number, footprint: readonly [number, number]): boolean {
  const halfW = footprint[0] / 2
  const halfD = footprint[1] / 2
  // Rotation is not read: at a corner the circumscribed square is the safe
  // answer whichever way the piece is turned, and a false negative here only
  // means one fewer thing to tell the user about.
  let off = 0
  for (const [dx, dy] of [[halfW, halfD], [halfW, -halfD], [-halfW, halfD], [-halfW, -halfD]] as const) {
    // Any room's floor, not the main one's: a wall drawn across a hall makes a
    // second room, and everything that ends up in it is still indoors.
    if (!roomAt(cells, x + dx, y + dy)) off += 1
  }
  // One corner in the wall's clearance band is a piece against a wall. Three
  // or four is a piece standing on nothing.
  return off >= 3
}

export interface RevalidateInput {
  readonly before: readonly WallPath[]
  readonly after: readonly WallPath[]
  readonly decor: readonly PlacedDecor[]
  readonly catalogue: readonly DecorCatalogueEntry[]
}

/**
 * Checks a scene against the walls it now has.
 *
 * `validatePlacement` answers the hard question — is this piece inside a wall
 * or overlapping another piece — because it is the same check the decorator
 * runs when it lays a plan out, and a piece it would not have placed is a
 * piece that should not stand. The raster answers the softer ones: whether
 * the piece is on any room's floor at all, and where it could go instead.
 */
export function revalidate({ before, after, decor, catalogue }: RevalidateInput): RevalidationResult {
  const boundsBefore = planBounds(before)
  const boundsAfter = planBounds(after)
  const spawnBefore = findSpawn(before, boundsBefore)
  const spawnAfter = findSpawn(after, boundsAfter)
  const spawnChanged =
    Math.hypot(
      spawnBefore.position[0] - spawnAfter.position[0],
      spawnBefore.position[2] - spawnAfter.position[2],
    ) > SPAWN_MOVED_M

  const cellsBefore = rasterOf(before, { x: spawnBefore.position[0], y: -spawnBefore.position[2] })
  const cellsAfter = rasterOf(after, { x: spawnAfter.position[0], y: -spawnAfter.position[2] })
  const roomsBefore = cellsBefore?.rooms.length ?? 0
  const roomsAfter = cellsAfter?.rooms.length ?? 0

  if (!cellsAfter) {
    return { conflicts: [], roomsBefore, roomsAfter, spawnChanged }
  }

  // Everything the decorator would still be willing to place. What it drops is
  // what the new walls have broken.
  const survived = new Set(validatePlacement(decor, wallsOf(after), catalogue).map((item) => item.id))
  const entries = new Map(catalogue.map((entry) => [entry.id, entry]))

  const conflicts: GeometryConflict[] = []
  for (const item of decor) {
    if (!item.visible) continue
    const entry = entries.get(item.decorId)
    // A piece whose catalogue entry is gone cannot be measured, and is not
    // something this edit broke.
    if (!entry) continue

    const x = item.position[0]
    const y = -item.position[2]
    const radius = Math.max(entry.footprint[0], entry.footprint[1]) / 2
    const room = roomAt(cellsAfter, x, y)
    const dropped = !survived.has(item.id)

    // A wall-mounted piece hangs in the clearance band by design, so "not on
    // any room's floor" is normal for it and only a real overlap counts.
    const onFloor = entry.mount === 'floor'
    let reason: GeometryConflict['reason'] | null = null
    if (dropped) reason = 'inside-wall'
    else if (onFloor && !room) reason = 'outside-room'
    else if (onFloor && overhangs(cellsAfter, x, y, entry.footprint)) reason = 'floating'
    if (reason === null) continue

    const free = onFloor ? nearestFree(cellsAfter, x, y, radius, true) : null
    conflicts.push({
      decorId: item.id,
      name: item.name,
      reason,
      position: [item.position[0], item.position[1], item.position[2]],
      suggestion: free ? [free.x, item.position[1], -free.y] : null,
    })
  }

  return { conflicts, roomsBefore, roomsAfter, spawnChanged }
}
