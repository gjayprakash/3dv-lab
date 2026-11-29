import type { BriefWall, DecorCatalogueEntry } from '@venue/shared'
import type { PlacedDecor } from '../../types/venue'

/**
 * The last word on where things go.
 *
 * `expandPlan` places items by rule and never checks them against each other
 * or against the walls — that would tangle eight expanders with the same
 * geometry. This pass does it once, in zone order, so whatever the plan listed
 * first wins a collision: the focal arch and the runner are kept and the chair
 * that would have stood in them is dropped, not the other way round.
 *
 * Everything is a convex polygon in world XZ — an item's footprint rotated by
 * its yaw, a wall as a thin rectangle — tested with the separating axis
 * theorem. Exact for rectangles, and cheap enough that a lavish plan of eighty
 * items against a hundred wall segments is a few thousand tests.
 */

/** Added to every footprint edge, so two items never sit flush. */
const MARGIN = 0.05
/**
 * Extruded wall thickness. Mirrors `DEFAULT_WALL_THICKNESS` in
 * `wallGeometry.ts`, which is not imported here because it drags in THREE and
 * this module must stay pure enough to unit test in Node.
 */
const WALL_THICKNESS = 0.15
/** How far outside the wall extents an item may sit before it is dropped. */
const BOUNDS_SLACK = 0.5

/** A point in world XZ. */
type Point = readonly [number, number]
type Polygon = readonly Point[]

interface Bounds {
  readonly minX: number
  readonly maxX: number
  readonly minZ: number
  readonly maxZ: number
}

/** Sides of the polygon that stands in for a round footprint. */
const CIRCLE_SIDES = 16

/**
 * Anything standing higher than this is on top of something — a centrepiece
 * on a table, an arch on a riser — and takes no part in floor collisions.
 */
const RAISED = 0.25

/** An item's rotated footprint, plus margin, as world-space corners. */
function footprintPolygon(item: PlacedDecor, entry: DecorCatalogueEntry): Polygon {
  const [width, depth] = entry.footprint
  const [cx, , cz] = item.position

  if (entry.shape === 'round') {
    // A polygon circumscribing the circle, so it errs on the side of too big.
    const radius = ((Math.max(width, depth) * item.scale) / 2 + MARGIN) / Math.cos(Math.PI / CIRCLE_SIDES)
    return Array.from({ length: CIRCLE_SIDES }, (_, k): Point => {
      const angle = (k / CIRCLE_SIDES) * Math.PI * 2
      return [cx + Math.cos(angle) * radius, cz + Math.sin(angle) * radius]
    })
  }

  const hx = (width * item.scale) / 2 + MARGIN
  const hz = (depth * item.scale) / 2 + MARGIN
  const cos = Math.cos(item.rotationY)
  const sin = Math.sin(item.rotationY)
  // Rotation about Y maps local (x, z) to (x cos + z sin, -x sin + z cos).
  const corner = (lx: number, lz: number): Point => [
    cx + lx * cos + lz * sin,
    cz - lx * sin + lz * cos,
  ]
  return [corner(-hx, -hz), corner(hx, -hz), corner(hx, hz), corner(-hx, hz)]
}

/** A wall segment as a thin rectangle in world XZ; plan y is world -z. */
function wallPolygon(wall: BriefWall): Polygon {
  const ax = wall.ax
  const az = -wall.ay
  const bx = wall.bx
  const bz = -wall.by
  const length = Math.hypot(bx - ax, bz - az)
  if (length < 1e-6) {
    const h = WALL_THICKNESS / 2
    return [[ax - h, az - h], [ax + h, az - h], [ax + h, az + h], [ax - h, az + h]]
  }
  const nx = (-(bz - az) / length) * (WALL_THICKNESS / 2)
  const nz = ((bx - ax) / length) * (WALL_THICKNESS / 2)
  return [[ax + nx, az + nz], [bx + nx, bz + nz], [bx - nx, bz - nz], [ax - nx, az - nz]]
}

/**
 * Projections closer than this count as separated.
 *
 * Rows are laid at exactly footprint + 0.1 m and every footprint carries a
 * 0.05 m margin, so neighbouring chairs meet edge to edge by design. Meeting is
 * not overlapping; without this, floating point decided which of them stayed.
 */
const TOUCH = 1e-6

/** Separating axis theorem for two convex polygons. */
function polygonsIntersect(a: Polygon, b: Polygon): boolean {
  for (const polygon of [a, b]) {
    for (let index = 0; index < polygon.length; index++) {
      const p = polygon[index]
      const q = polygon[(index + 1) % polygon.length]
      if (!p || !q) continue
      // The edge normal is a candidate separating axis.
      const nx = q[1] - p[1]
      const nz = -(q[0] - p[0])
      let minA = Infinity
      let maxA = -Infinity
      for (const [x, z] of a) {
        const projection = x * nx + z * nz
        if (projection < minA) minA = projection
        if (projection > maxA) maxA = projection
      }
      let minB = Infinity
      let maxB = -Infinity
      for (const [x, z] of b) {
        const projection = x * nx + z * nz
        if (projection < minB) minB = projection
        if (projection > maxB) maxB = projection
      }
      if (maxA <= minB + TOUCH || maxB <= minA + TOUCH) return false
    }
  }
  return true
}

/** World-space extents of the walls; the plan is wherever they are. */
function boundsOf(walls: readonly BriefWall[]): Bounds | null {
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (const wall of walls) {
    for (const [x, z] of [[wall.ax, -wall.ay], [wall.bx, -wall.by]] as const) {
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (z < minZ) minZ = z
      if (z > maxZ) maxZ = z
    }
  }
  return Number.isFinite(minX) ? { minX, maxX, minZ, maxZ } : null
}

/** Why an item did not survive the pass. */
export type PlacementFault = 'outside-plan' | 'inside-wall' | 'overlaps-item'

/**
 * One pass over the items, answering both questions at once.
 *
 * `expandPlan` wants the survivors so it can build a scene; the studio wants
 * the casualties so it can mark them. Same walk, same polygons, same order —
 * asked twice it would be two rules that agree until one of them is edited.
 *
 * Floor-mounted furniture is dropped if it meets a wall or a floor item kept
 * before it. Flooring (runners, carpets, risers), wall- or ceiling-mounted
 * pieces, and anything raised off the floor are never blockers and are never
 * dropped for overlap — a runner is meant to have chairs beside it, a
 * chandelier to hang over a table, a centrepiece to stand on one — only for
 * lying outside the plan altogether.
 */
function scan(
  items: readonly PlacedDecor[],
  walls: readonly BriefWall[],
  catalogue: readonly DecorCatalogueEntry[],
): { kept: PlacedDecor[]; faults: Map<string, PlacementFault> } {
  const entries = new Map(catalogue.map((entry) => [entry.id, entry]))
  const wallPolygons = walls.map(wallPolygon)
  const bounds = boundsOf(walls)

  const kept: PlacedDecor[] = []
  const faults = new Map<string, PlacementFault>()
  const blockers: Polygon[] = []

  for (const item of items) {
    const entry = entries.get(item.decorId)
    if (!entry) continue

    if (bounds) {
      const [x, , z] = item.position
      if (
        x < bounds.minX - BOUNDS_SLACK ||
        x > bounds.maxX + BOUNDS_SLACK ||
        z < bounds.minZ - BOUNDS_SLACK ||
        z > bounds.maxZ + BOUNDS_SLACK
      ) {
        faults.set(item.id, 'outside-plan')
        continue
      }
    }

    const blocksOthers =
      entry.mount === 'floor' && entry.category !== 'flooring' && item.position[1] < RAISED
    if (!blocksOthers) {
      kept.push(item)
      continue
    }

    const polygon = footprintPolygon(item, entry)
    if (wallPolygons.some((wall) => polygonsIntersect(polygon, wall))) {
      faults.set(item.id, 'inside-wall')
      continue
    }
    if (blockers.some((other) => polygonsIntersect(polygon, other))) {
      faults.set(item.id, 'overlaps-item')
      continue
    }

    kept.push(item)
    blockers.push(polygon)
  }

  return { kept, faults }
}

/** The items that fit, in plan order, for building a scene. */
export function validatePlacement(
  items: readonly PlacedDecor[],
  walls: readonly BriefWall[],
  catalogue: readonly DecorCatalogueEntry[],
): PlacedDecor[] {
  return scan(items, walls, catalogue).kept
}

/**
 * The items that do not fit, for marking in the studio.
 *
 * The studio keeps what the placer would have dropped — the user put it there
 * and a piece that vanishes on release is worse than one that is wrong — so it
 * needs the same verdict without the filtering.
 */
export function placementFaults(
  items: readonly PlacedDecor[],
  walls: readonly BriefWall[],
  catalogue: readonly DecorCatalogueEntry[],
): Map<string, PlacementFault> {
  return scan(items, walls, catalogue).faults
}
