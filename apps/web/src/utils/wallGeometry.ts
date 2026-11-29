import * as THREE from 'three'
import type { OpeningKind, WallOpening } from '@venue/shared'
import type { Point2D, WallPath } from '../types'

/**
 * Builds 3D wall geometry from parsed floor-plan paths.
 *
 * Shared by both tools: the Floor Plan mode extrudes every path into one merged
 * mesh (one draw call, one physics trimesh), while the Venue Decorator extrudes
 * each path separately so individual walls can be themed. Both need identical
 * shapes, so the shape maths lives here rather than being duplicated.
 *
 * Plan space is metres, Y-up. Extrusion runs along +Z and is then rotated -90
 * degrees about X and baked in, so plan `(x, y)` lands at world `(x, 0, -y)`
 * with the wall standing up in +Y and the mesh transform left as identity.
 */

export const DEFAULT_WALL_THICKNESS = 0.15

/**
 * Clear height of an opening when it does not say, by what it is.
 *
 * An arch or a plain gap runs to the ceiling and has no header; a door has one
 * above it. `kind` decides the default and nothing else — the geometry is built
 * the same way whatever the opening is called.
 */
const OPENING_HEIGHT: Readonly<Record<OpeningKind, number | null>> = {
  entrance: 2.1,
  door: 2.1,
  'double-door': 2.1,
  window: 1.5,
  arch: null,
  gap: null,
}

/** Default clear width, for an opening added without one. */
export const OPENING_WIDTH: Readonly<Record<OpeningKind, number>> = {
  entrance: 1.8,
  door: 0.9,
  'double-door': 1.6,
  window: 1.2,
  arch: 2,
  gap: 1,
}

/** The clear height of an opening in a wall of this height; null for full height. */
export function openingHeight(opening: WallOpening, wallHeight: number): number | null {
  const clear = opening.height ?? OPENING_HEIGHT[opening.kind]
  if (clear === null || clear === undefined) return null
  return clear >= wallHeight ? null : clear
}

/** A stretch of a path, in metres along it, where there is no wall. */
interface Cut {
  readonly from: number
  readonly to: number
  readonly clear: number | null
}

/**
 * Where a path's openings cut it, in metres along the path.
 *
 * `t` is a fraction of the **whole path's** length, not of one segment, and it
 * marks where the opening *begins*; the gap runs `width` metres on from there.
 *
 * Only an opening strictly inside the path cuts anything, and that is what
 * keeps every plan already in the database rendering exactly as it does now.
 * Until this change nothing read `openings` at all: a doorway was made by the
 * cleanup pipeline splitting the polyline in two and leaving a physical gap,
 * and the record was filed on one of the two pieces as a marker — `t = 1` on
 * the piece whose end meets the gap, `t = 0` on the piece whose start does.
 * `attachOpenings` writes no other value, and `spawn.ts` reads it back the same
 * way, placing the gap's centre half a width *past* the end of the wall.
 *
 * So a legacy record describes a gap outside its own path, and cutting at it
 * would cut a hole where there is already a hole. Requiring `0 < t < 1` makes
 * every one of them a no-op. It is also the right rule on its own terms: an
 * opening flush with the end of a wall has no jamb on one side, which makes it
 * a shorter wall rather than a doorway.
 */
function cutsFor(path: WallPath, total: number): Cut[] {
  const openings = path.openings
  if (!openings || openings.length === 0 || total <= 0) return []

  const cuts: Cut[] = []
  for (const opening of openings) {
    if (!(opening.t > 0 && opening.t < 1)) continue
    if (!(opening.width > 0)) continue
    const from = opening.t * total
    const to = Math.min(total, from + opening.width)
    if (to - from <= 1e-6) continue
    cuts.push({ from, to, clear: openingHeight(opening, path.height) })
  }
  if (cuts.length < 2) return cuts

  // Overlapping openings become one hole. Two doors a hand's breadth apart are
  // one wide doorway in the geometry, and a header over both.
  cuts.sort((a, b) => a.from - b.from)
  const merged: Cut[] = []
  for (const cut of cuts) {
    const last = merged[merged.length - 1]
    if (last && cut.from <= last.to + 1e-6) {
      merged[merged.length - 1] = {
        from: last.from,
        to: Math.max(last.to, cut.to),
        // The taller opening wins: a header can only be as low as the lowest
        // thing it has to clear.
        clear: last.clear === null || cut.clear === null ? null : Math.max(last.clear, cut.clear),
      }
      continue
    }
    merged.push(cut)
  }
  return merged
}

/**
 * Turns one straight run into a closed rectangle in the extrusion plane.
 *
 * A parsed path is a centreline with no width, and a zero-area shape extrudes
 * to nothing, so each segment is offset by half the wall thickness either side.
 * Both ends are also pushed out by half the thickness: adjacent segments then
 * overlap at corners instead of leaving a notch, which is cheap and robust
 * compared with computing real mitre joints.
 */
function segmentShape(
  from: Point2D,
  to: Point2D,
  halfThickness: number,
  /**
   * Whether to push each end out by half the thickness.
   *
   * True at a corner, where the overlap is what closes the notch. False at the
   * jamb of a doorway, where pushing out would eat half the wall's thickness
   * off each side of the opening and quietly narrow a 0.9 m door to 0.75 m.
   */
  extendStart = true,
  extendEnd = true,
): THREE.Shape | null {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const length = Math.hypot(dx, dy)
  if (length < 1e-6) return null

  const ux = dx / length
  const uy = dy / length
  // Outward normal of the segment.
  const nx = -uy * halfThickness
  const ny = ux * halfThickness
  const startOut = extendStart ? halfThickness : 0
  const endOut = extendEnd ? halfThickness : 0
  const ax = from.x - ux * startOut
  const ay = from.y - uy * startOut
  const bx = to.x + ux * endOut
  const by = to.y + uy * endOut

  const shape = new THREE.Shape()
  shape.moveTo(ax + nx, ay + ny)
  shape.lineTo(bx + nx, by + ny)
  shape.lineTo(bx - nx, by - ny)
  shape.lineTo(ax - nx, ay - ny)
  shape.closePath()
  return shape
}

/** One path's wall, and the headers over whatever it is cut by. */
interface PathShapes {
  /** Floor to ceiling, with the openings taken out. */
  readonly full: THREE.Shape[]
  /** The strip above each opening, grouped by the height it starts at. */
  readonly headers: readonly { readonly clear: number; readonly shapes: THREE.Shape[] }[]
}

/** A point a given distance along a segment. */
function along(from: Point2D, to: Point2D, distance: number, length: number): Point2D {
  const k = length <= 0 ? 0 : distance / length
  return { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k }
}

/**
 * Every segment of one path as thickness rectangles, minus its openings.
 *
 * Openings are measured along the whole path, so the walk accumulates arc
 * length and each segment asks which cuts land on it. A path with no cuts
 * emits exactly what it emitted before this function knew about openings —
 * same shapes, same order, same vertices.
 */
function shapesForPath(path: WallPath, halfThickness: number): PathShapes {
  const { points } = path
  if (points.length < 2) return { full: [], headers: [] }

  const limit = path.closed ? points.length : points.length - 1
  const lengths: number[] = []
  let total = 0
  for (let i = 0; i < limit; i++) {
    const from = points[i]
    const to = points[(i + 1) % points.length]
    const length = from && to ? Math.hypot(to.x - from.x, to.y - from.y) : 0
    lengths.push(length)
    total += length
  }

  const cuts = cutsFor(path, total)
  const full: THREE.Shape[] = []
  const headers = new Map<number, THREE.Shape[]>()

  let walked = 0
  for (let i = 0; i < limit; i++) {
    const from = points[i]
    const to = points[(i + 1) % points.length]
    const length = lengths[i] as number
    const start = walked
    const end = walked + length
    walked = end
    if (!from || !to || length <= 0) continue

    // No opening touches this segment: the original single rectangle.
    const here = cuts.filter((cut) => cut.to > start + 1e-6 && cut.from < end - 1e-6)
    if (here.length === 0) {
      const shape = segmentShape(from, to, halfThickness)
      if (shape) full.push(shape)
      continue
    }

    // The wall either side of every hole. `cursor` walks the segment leaving
    // out each cut in turn; the piece after the last cut closes the run.
    let cursor = start
    for (const cut of here) {
      const holeFrom = Math.max(cut.from, start)
      const holeTo = Math.min(cut.to, end)
      if (holeFrom > cursor + 1e-6) {
        const shape = segmentShape(
          along(from, to, cursor - start, length),
          along(from, to, holeFrom - start, length),
          halfThickness,
          cursor <= start + 1e-6,
          false,
        )
        if (shape) full.push(shape)
      }
      cursor = Math.max(cursor, holeTo)

      if (cut.clear !== null) {
        // The lintel bears on the wall either side, so it runs the full width
        // of the hole and overlaps both jambs.
        const shape = segmentShape(
          along(from, to, holeFrom - start, length),
          along(from, to, holeTo - start, length),
          halfThickness,
        )
        if (shape) {
          const group = headers.get(cut.clear)
          if (group) group.push(shape)
          else headers.set(cut.clear, [shape])
        }
      }
    }
    if (cursor < end - 1e-6) {
      const shape = segmentShape(
        along(from, to, cursor - start, length),
        to,
        halfThickness,
        false,
      )
      if (shape) full.push(shape)
    }
  }

  return {
    full,
    headers: [...headers.entries()].sort((a, b) => a[0] - b[0]).map(([clear, shapes]) => ({ clear, shapes })),
  }
}

function extrude(shapes: THREE.Shape[], height: number, liftY = 0): THREE.ExtrudeGeometry {
  const geometry = new THREE.ExtrudeGeometry(shapes, {
    depth: height,
    bevelEnabled: false,
    steps: 1,
  })
  // Bake the stand-up rotation so the mesh transform stays identity and Rapier
  // can derive a collider straight from the vertices.
  geometry.rotateX(-Math.PI / 2)
  // A header starts at the top of its opening rather than at the floor. Baked
  // in for the same reason as the rotation.
  if (liftY !== 0) geometry.translate(0, liftY, 0)
  geometry.computeVertexNormals()
  return geometry
}

export interface WallGeometryEntry {
  /** The originating `WallPath.id`. */
  readonly pathId: string
  readonly geometry: THREE.ExtrudeGeometry
  /**
   * True for the strip above a doorway.
   *
   * A path with a door produces two entries — the wall and its header — so a
   * `pathId` is no longer unique in the list. Anything keying off it has to
   * cope with seeing it twice; anything keying off identity should use the
   * index as well.
   */
  readonly header?: true
}

/**
 * One geometry per path, so each wall run carries its own material and can be
 * themed independently. Costs a draw call per wall, which is the price of
 * per-wall colour.
 */
export function buildWallGeometries(
  paths: readonly WallPath[],
  thickness: number = DEFAULT_WALL_THICKNESS,
): WallGeometryEntry[] {
  const half = thickness / 2
  const out: WallGeometryEntry[] = []
  for (const path of paths) {
    if (path.height <= 0) continue
    const { full, headers } = shapesForPath(path, half)
    if (full.length > 0) out.push({ pathId: path.id, geometry: extrude(full, path.height) })
    for (const header of headers) {
      const depth = path.height - header.clear
      if (depth <= 1e-6) continue
      out.push({ pathId: path.id, geometry: extrude(header.shapes, depth, header.clear), header: true })
    }
  }
  return out
}

export interface PlanBounds {
  readonly minX: number
  readonly maxX: number
  readonly minZ: number
  readonly maxZ: number
  readonly width: number
  readonly depth: number
  readonly height: number
  readonly centerX: number
  readonly centerZ: number
}

/**
 * World-space extents of the plan, for sizing the floor and framing the camera.
 * Plan `y` maps to world `-z`, so the z range is the negated y range.
 */
export function planBounds(paths: readonly WallPath[]): PlanBounds | null {
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  let height = 0

  for (const path of paths) {
    height = Math.max(height, path.height)
    for (const point of path.points) {
      if (point.x < minX) minX = point.x
      if (point.x > maxX) maxX = point.x
      if (point.y < minY) minY = point.y
      if (point.y > maxY) maxY = point.y
    }
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null

  const minZ = -maxY
  const maxZ = -minY
  return {
    minX,
    maxX,
    minZ,
    maxZ,
    width: maxX - minX,
    depth: maxZ - minZ,
    height,
    centerX: (minX + maxX) / 2,
    centerZ: (minZ + maxZ) / 2,
  }
}
