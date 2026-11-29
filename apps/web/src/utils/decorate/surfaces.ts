import type { DecorationPlan, RoomBrief } from '@venue/shared'
import type { WallPath } from '../../types'
import type { SurfaceColors, SurfaceId } from '../../types/venue'
import { CEILING_SURFACE_ID, FLOOR_SURFACE_ID, wallSurfaceId } from '../venueSurfaces'
import { focalWallIdOf } from './expand'

/**
 * The surface colours a plan paints, keyed the way the store keys them.
 *
 * A plan names four colours — floor, ceiling, walls, focal wall — but the
 * store paints per wall *run*, and the brief names wall *segments* as
 * `<runId>#<index>`. So every run takes the wall colour, the run that owns the
 * focal segment takes the focal colour, and texturing applies to that same run,
 * and only when there is a board image to texture with.
 *
 * Except when that run is the building's closed outline. On most plans the
 * focal segment is one side of the outline, and painting the run would turn
 * the entire perimeter the accent colour — the opposite of a focal wall. The
 * accent then shows only on the decor, which is where a stylist would put it
 * in a room whose walls cannot be painted one at a time.
 */
export function surfacesFor(
  plan: DecorationPlan,
  brief: RoomBrief,
  wallPaths: readonly WallPath[],
  hasBoardImage: boolean,
): { readonly colors: SurfaceColors; readonly textured: readonly SurfaceId[] } {
  const focalSegment = focalWallIdOf(plan, brief)
  const focalRunId = focalSegment?.split('#')[0] ?? null
  const focalRun =
    focalRunId !== null && wallPaths.some((path) => path.id === focalRunId && !path.closed)
      ? focalRunId
      : null

  const colors: Record<SurfaceId, string> = {
    [FLOOR_SURFACE_ID]: plan.surfaces.floor,
    [CEILING_SURFACE_ID]: plan.surfaces.ceiling,
  }
  for (const path of wallPaths) {
    colors[wallSurfaceId(path.id)] =
      path.id === focalRun ? plan.surfaces.focalWall : plan.surfaces.walls
  }

  const textured =
    plan.surfaces.textureFocalWall && hasBoardImage && focalRun ? [wallSurfaceId(focalRun)] : []
  return { colors, textured }
}
