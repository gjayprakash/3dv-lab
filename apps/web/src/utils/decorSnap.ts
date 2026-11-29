import type { BriefWall } from '@venue/shared'
import type { DecorDefinition, PlacedDecor } from '../types/venue'

/**
 * What a dragged piece lines up with.
 *
 * Arranging a venue is mostly repetition — a row of chairs, a line of
 * pedestals, a centrepiece on a table — and the difference between a tool that
 * is quick and one that is not is whether it notices. Alignment is the part
 * people miss without being able to name it: they do not ask for guides, they
 * just find that the chairs never quite line up.
 *
 * Plan space throughout: x and y, where plan y is world −z. The candidates are
 * gathered once when a drag begins, not per pointer event — otherwise every
 * frame is O(everything in the room).
 */

export type DecorSnapKind = 'wall' | 'centre' | 'edge' | 'align' | 'grid' | 'free'

/**
 * A line to draw through whatever the piece caught on.
 *
 * A plain segment rather than an axis and an offset, because a wall runs at
 * whatever angle it was drawn at, and one shape the view can draw without
 * asking what kind it is is worth more than the arithmetic it saves.
 */
export interface SnapGuide {
  readonly kind: DecorSnapKind
  readonly ax: number
  readonly ay: number
  readonly bx: number
  readonly by: number
}

export interface SnapTarget {
  readonly id: string
  readonly x: number
  readonly y: number
  readonly halfW: number
  readonly halfD: number
}

/** Everything a drag could line up with, gathered once when it starts. */
export interface SnapContext {
  readonly walls: readonly BriefWall[]
  readonly neighbours: readonly SnapTarget[]
  /** Screen pixels per metre, so the tolerance is a screen distance. */
  readonly scale: number
}

export interface SnapOutcome {
  readonly x: number
  readonly y: number
  readonly kind: DecorSnapKind
  /** Set when snapping to a wall, which lends the piece its angle. */
  readonly rotationY?: number
  readonly guides: readonly SnapGuide[]
}

/** How near, in screen pixels. The same finger's width at any zoom. */
const TOLERANCE_PX = 10
/** A floor piece stands this far off a wall rather than clipping into it. */
export const WALL_STANDOFF_M = 0.05
/** Nothing further than this from the drag is worth considering. */
const GATHER_REACH_M = 8
/** The nudge grid, matching the gizmo's translation snap. */
export const GRID_M = 0.05

/**
 * The nearby things, measured once.
 *
 * Everything in the room is the wrong set: a hall holds three hundred pieces
 * and a chair can only line up with what is near it. Eight metres is about the
 * distance over which an alignment still reads as deliberate.
 */
export function gatherSnapTargets(
  all: readonly PlacedDecor[],
  draggedId: string,
  byId: (decorId: string) => DecorDefinition | undefined,
  around: { x: number; y: number },
  reach = GATHER_REACH_M,
): SnapTarget[] {
  const out: SnapTarget[] = []
  for (const item of all) {
    if (item.id === draggedId || !item.visible) continue
    const x = item.position[0]
    const y = -item.position[2]
    if (Math.hypot(x - around.x, y - around.y) > reach) continue
    const definition = byId(item.decorId)
    const footprint = definition?.footprint ?? [0.5, 0.5]
    out.push({
      id: item.id,
      x,
      y,
      halfW: ((footprint[0] ?? 0.5) * item.scale) / 2,
      halfD: ((footprint[1] ?? 0.5) * item.scale) / 2,
    })
  }
  return out
}

function nearestOnSegment(px: number, py: number, wall: BriefWall): { x: number; y: number; t: number } {
  const dx = wall.bx - wall.ax
  const dy = wall.by - wall.ay
  const lengthSquared = dx * dx + dy * dy
  if (lengthSquared <= 1e-12) return { x: wall.ax, y: wall.ay, t: 0 }
  const t = Math.max(0, Math.min(1, ((px - wall.ax) * dx + (py - wall.ay) * dy) / lengthSquared))
  return { x: wall.ax + dx * t, y: wall.ay + dy * t, t }
}

/**
 * Where a dragged piece really goes.
 *
 * In order: a wall, then the middle of a neighbour, then a neighbour's edge,
 * then sharing a line with the neighbours around it, then the grid. Only the
 * first that answers is taken — a weak snap must never pull a piece off a
 * strong one — except that alignment on the two axes is resolved separately,
 * because lining up in x and in y at once is exactly what a grid of tables
 * wants.
 */
export function snapDecor(
  at: { x: number; y: number },
  context: SnapContext,
  options: {
    readonly half: { readonly w: number; readonly d: number }
    readonly mount?: DecorDefinition['mount']
    readonly enabled?: boolean
    readonly tolerancePx?: number
  },
): SnapOutcome {
  const { enabled = true, mount = 'floor', half } = options
  if (!enabled) return { x: at.x, y: at.y, kind: 'free', guides: [] }
  const tolerance = (options.tolerancePx ?? TOLERANCE_PX) / Math.max(context.scale, 1e-6)

  // 1. A wall. A wall piece goes flush and takes the wall's angle; a floor
  //    piece stops a standoff short rather than sinking into the plaster.
  // The piece comes to rest a standoff short of the wall, so the reach has to
  // include that standoff: a chair dragged to within a finger's width of where
  // it will sit is a chair the wall should catch, and measuring the cursor
  // against the plaster instead means it never does.
  const standoff = mount === 'wall' ? 0 : half.d + WALL_STANDOFF_M
  let bestWall: { x: number; y: number; away: number; wall: BriefWall } | null = null
  for (const wall of context.walls) {
    const foot = nearestOnSegment(at.x, at.y, wall)
    const away = Math.hypot(foot.x - at.x, foot.y - at.y)
    if (Math.abs(away - standoff) <= tolerance && (!bestWall || away < bestWall.away)) {
      bestWall = { ...foot, away, wall }
    }
  }
  if (bestWall) {
    const wall = bestWall.wall
    const length = Math.hypot(wall.bx - wall.ax, wall.by - wall.ay) || 1
    // Outward normal, pointing back toward where the piece was.
    const nx = -(wall.by - wall.ay) / length
    const ny = (wall.bx - wall.ax) / length
    const side = (at.x - bestWall.x) * nx + (at.y - bestWall.y) * ny >= 0 ? 1 : -1
    return {
      x: bestWall.x + nx * side * standoff,
      y: bestWall.y + ny * side * standoff,
      kind: 'wall',
      // Facing away from the wall it stands against.
      rotationY: Math.atan2(nx * side, ny * side),
      guides: [{ kind: 'wall', ax: wall.ax, ay: wall.ay, bx: wall.bx, by: wall.by }],
    }
  }

  // 2. The middle of a neighbour — a centrepiece on its table. Marked with a
  //    cross through the piece underneath, which is the only way to see that
  //    it landed on the middle rather than near it.
  for (const other of context.neighbours) {
    if (Math.hypot(other.x - at.x, other.y - at.y) <= tolerance) {
      const arm = Math.max(other.halfW, other.halfD, 0.25)
      return {
        x: other.x,
        y: other.y,
        kind: 'centre',
        guides: [
          { kind: 'centre', ax: other.x - arm, ay: other.y, bx: other.x + arm, by: other.y },
          { kind: 'centre', ax: other.x, ay: other.y - arm, bx: other.x, by: other.y + arm },
        ],
      }
    }
  }

  // 3. A neighbour's edge — a chair against the chair beside it. The guide is
  //    the line the two pieces now share.
  for (const other of context.neighbours) {
    const edges = [
      { x: other.x + other.halfW + half.w, y: other.y, along: 'y' as const, at: other.x + other.halfW },
      { x: other.x - other.halfW - half.w, y: other.y, along: 'y' as const, at: other.x - other.halfW },
      { x: other.x, y: other.y + other.halfD + half.d, along: 'x' as const, at: other.y + other.halfD },
      { x: other.x, y: other.y - other.halfD - half.d, along: 'x' as const, at: other.y - other.halfD },
    ]
    for (const edge of edges) {
      if (Math.hypot(edge.x - at.x, edge.y - at.y) > tolerance) continue
      const guide: SnapGuide =
        edge.along === 'y'
          ? { kind: 'edge', ax: edge.at, ay: other.y - other.halfD, bx: edge.at, by: other.y + other.halfD }
          : { kind: 'edge', ax: other.x - other.halfW, ay: edge.at, bx: other.x + other.halfW, by: edge.at }
      return { x: edge.x, y: edge.y, kind: 'edge', guides: [guide] }
    }
  }

  // 4. Sharing a line with the neighbours. Both axes at once, because a grid
  //    of tables lines up in two directions and snapping one at a time makes
  //    the second impossible to hit.
  let x = at.x
  let y = at.y
  const guides: SnapGuide[] = []
  const onX = context.neighbours.filter((other) => Math.abs(other.x - at.x) <= tolerance)
  const onY = context.neighbours.filter((other) => Math.abs(other.y - at.y) <= tolerance)
  if (onX.length > 0) {
    const nearest = onX.reduce((best, other) => (Math.abs(other.x - at.x) < Math.abs(best.x - at.x) ? other : best))
    x = nearest.x
    const ys = [at.y, ...onX.map((other) => other.y)]
    guides.push({ kind: 'align', ax: x, ay: Math.min(...ys), bx: x, by: Math.max(...ys) })
  }
  if (onY.length > 0) {
    const nearest = onY.reduce((best, other) => (Math.abs(other.y - at.y) < Math.abs(best.y - at.y) ? other : best))
    y = nearest.y
    const xs = [at.x, ...onY.map((other) => other.x)]
    guides.push({ kind: 'align', ax: Math.min(...xs), ay: y, bx: Math.max(...xs), by: y })
  }
  if (guides.length > 0) return { x, y, kind: 'align', guides }

  // 5. The grid.
  const gx = Math.round(at.x / GRID_M) * GRID_M
  const gy = Math.round(at.y / GRID_M) * GRID_M
  if (Math.hypot(gx - at.x, gy - at.y) <= tolerance) {
    return { x: gx, y: gy, kind: 'grid', guides: [] }
  }
  return { x: at.x, y: at.y, kind: 'free', guides: [] }
}

/**
 * How many screen pixels a metre covers at the depth the piece sits at.
 *
 * The snap tolerance is a screen distance, so it needs this to become a plan
 * distance. Taken from the camera's field of view and its distance to the
 * piece, which is exact for a perspective camera at that depth and close
 * enough either side of it.
 */
export function pixelsPerMetre(
  camera: { readonly fov?: number; readonly position: { x: number; y: number; z: number } },
  viewportHeight: number,
  at: readonly [number, number, number],
): number {
  const fov = camera.fov ?? 50
  const away = Math.hypot(camera.position.x - at[0], camera.position.y - at[1], camera.position.z - at[2])
  if (away <= 1e-6) return 1
  // Height of the visible world at that distance, in metres.
  const span = 2 * away * Math.tan(((fov / 2) * Math.PI) / 180)
  return span <= 1e-6 ? 1 : viewportHeight / span
}

/** Steps a turn to 15°, and hard to a right angle when it is nearly one. */
export function snapTurn(radians: number): number {
  const step = Math.PI / 12
  const square = Math.round(radians / (Math.PI / 2)) * (Math.PI / 2)
  if (Math.abs(radians - square) <= (5 * Math.PI) / 180) return square
  return Math.round(radians / step) * step
}
