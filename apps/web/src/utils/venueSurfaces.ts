import type { WallPath } from '../types'
import type { SurfaceId, SurfaceKind, SurfaceMeta } from '../types/venue'

/**
 * The themable surfaces of the venue.
 *
 * These are *derived from the uploaded floor plan*, not a fixed list: the venue
 * is whatever the plan extruded into, so each parsed wall run becomes its own
 * themable surface, plus the floor and ceiling that close the space.
 */

export const FLOOR_SURFACE_ID: SurfaceId = 'floor'
export const CEILING_SURFACE_ID: SurfaceId = 'ceiling'

/** Surface id for a parsed wall run. */
export function wallSurfaceId(pathId: string): SurfaceId {
  return `wall:${pathId}`
}

const DEFAULT_COLORS: Readonly<Record<SurfaceKind, string>> = {
  wall: '#e8e3da',
  floor: '#8d7f6e',
  ceiling: '#f2efe9',
}

export function defaultColorFor(kind: SurfaceKind): string {
  return DEFAULT_COLORS[kind]
}

/**
 * Builds the surface list for a parsed plan.
 *
 * Walls are numbered in parse order. The first path is usually the building
 * outline (the parser reports it `closed`), so it is labelled as such — that is
 * the one people reach for first when theming.
 */
export function deriveSurfaces(wallPaths: readonly WallPath[]): SurfaceMeta[] {
  const surfaces: SurfaceMeta[] = wallPaths.map((path, index) => ({
    id: wallSurfaceId(path.id),
    kind: 'wall',
    label: path.closed ? `Perimeter ${index + 1}` : `Wall ${index + 1}`,
    defaultColor: DEFAULT_COLORS.wall,
  }))

  if (wallPaths.length > 0) {
    surfaces.push(
      { id: FLOOR_SURFACE_ID, kind: 'floor', label: 'Floor / Carpet', defaultColor: DEFAULT_COLORS.floor },
      { id: CEILING_SURFACE_ID, kind: 'ceiling', label: 'Ceiling', defaultColor: DEFAULT_COLORS.ceiling },
    )
  }
  return surfaces
}
