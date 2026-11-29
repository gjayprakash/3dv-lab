import type { Point2D, WallPath } from '../../types'
import { strokeWalls } from '../../utils/plan/strokeWalls'
import { pointAlong } from '../../utils/plan/hitTest'
import { gridSpacing, toScreen } from '../../utils/plan/viewport'
import type { Viewport } from '../../utils/plan/viewport'
import type { SnapResult } from '../../utils/plan/snap'

/**
 * One frame of the plan editor.
 *
 * Kept apart from the component so that what is on screen is a function of
 * state and nothing else: no refs, no React, no side effects beyond the
 * context it is handed. The component owns when to draw; this owns what.
 */

const GROUND = '#0e1116'
const GRID = '#1b2230'
const GRID_MAJOR = '#273244'
const WALL = '#8aa0bd'
const SELECTED = '#f0b429'
const HOVER = '#c7d5e8'
const DRAFT = '#3ddc97'
const OPENING = '#ffb020'
const SNAP = '#3ddc97'
const TEXT = '#8b98a9'

export interface SceneState {
  readonly view: Viewport
  readonly paths: readonly WallPath[]
  readonly selected: ReadonlySet<string>
  readonly hoverId: string | null
  /** Points of the run being drawn, with the cursor as the last one. */
  readonly draft: readonly Point2D[] | null
  readonly snap: SnapResult | null
  /** The rectangle being dragged out by the room tool. */
  readonly rect: { readonly from: Point2D; readonly to: Point2D } | null
}

function label(context: CanvasRenderingContext2D, text: string, at: Point2D, colour = TEXT): void {
  context.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace'
  context.textBaseline = 'middle'
  const width = context.measureText(text).width
  context.fillStyle = 'rgba(14,17,22,0.82)'
  context.fillRect(at.x - 3, at.y - 8, width + 6, 16)
  context.fillStyle = colour
  context.fillText(text, at.x, at.y)
}

/** The metric grid, labelled, so a pixel always has a known worth. */
function drawGrid(context: CanvasRenderingContext2D, view: Viewport): number {
  const step = gridSpacing(view.scale)
  const topLeft = { x: view.centre.x - view.width / 2 / view.scale, y: view.centre.y + view.height / 2 / view.scale }
  const bottomRight = { x: view.centre.x + view.width / 2 / view.scale, y: view.centre.y - view.height / 2 / view.scale }

  context.lineWidth = 1
  for (let x = Math.ceil(topLeft.x / step) * step; x <= bottomRight.x; x += step) {
    // Every fifth line heavier, so the eye can count without reading labels.
    const major = Math.abs(x / step) % 5 < 1e-6
    context.strokeStyle = major ? GRID_MAJOR : GRID
    const at = toScreen(view, { x, y: 0 })
    context.beginPath()
    context.moveTo(Math.round(at.x) + 0.5, 0)
    context.lineTo(Math.round(at.x) + 0.5, view.height)
    context.stroke()
  }
  for (let y = Math.ceil(bottomRight.y / step) * step; y <= topLeft.y; y += step) {
    const major = Math.abs(y / step) % 5 < 1e-6
    context.strokeStyle = major ? GRID_MAJOR : GRID
    const at = toScreen(view, { x: 0, y })
    context.beginPath()
    context.moveTo(0, Math.round(at.y) + 0.5)
    context.lineTo(view.width, Math.round(at.y) + 0.5)
    context.stroke()
  }
  return step
}

/** A run's length and bearing, written where it is being drawn. */
function measure(context: CanvasRenderingContext2D, view: Viewport, from: Point2D, to: Point2D): void {
  const length = Math.hypot(to.x - from.x, to.y - from.y)
  if (length < 1e-3) return
  let degrees = (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI
  if (degrees < 0) degrees += 360
  const mid = toScreen(view, { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 })
  label(context, `${length.toFixed(2)} m  ${degrees.toFixed(0)}°`, { x: mid.x + 10, y: mid.y - 10 }, DRAFT)
}

export function drawScene(context: CanvasRenderingContext2D, state: SceneState): void {
  const { view, paths } = state
  const project = (point: Point2D): Point2D => toScreen(view, point)

  context.fillStyle = GROUND
  context.fillRect(0, 0, view.width, view.height)
  const step = drawGrid(context, view)

  // Walls, then the ones picked out on top of them.
  const plain = paths.filter((path) => !state.selected.has(path.id) && path.id !== state.hoverId)
  const hovered = paths.filter((path) => path.id === state.hoverId && !state.selected.has(path.id))
  const chosen = paths.filter((path) => state.selected.has(path.id))
  strokeWalls(context, plain, project, { color: WALL, width: 2 })
  strokeWalls(context, hovered, project, { color: HOVER, width: 3 })
  strokeWalls(context, chosen, project, { color: SELECTED, width: 3.5 })

  // Corners of what is selected, so it is obvious they can be dragged.
  context.fillStyle = SELECTED
  for (const path of chosen) {
    for (const point of path.points) {
      const at = project(point)
      context.beginPath()
      context.arc(at.x, at.y, 4, 0, Math.PI * 2)
      context.fill()
    }
  }

  // Openings, at the middle of the gap they describe.
  for (const path of paths) {
    for (const opening of path.openings ?? []) {
      if (!(opening.t > 0 && opening.t < 1)) continue
      const centre = pointAlong(path, opening.t)
      if (!centre) continue
      const at = project(centre)
      context.strokeStyle = OPENING
      context.lineWidth = 3
      context.beginPath()
      context.arc(at.x, at.y, 5, 0, Math.PI * 2)
      context.stroke()
    }
  }

  // The run in progress, with its measurement.
  if (state.draft && state.draft.length >= 2) {
    const draft: WallPath = { id: 'draft', points: [...state.draft], height: 1, closed: false }
    strokeWalls(context, [draft], project, { color: DRAFT, width: 2 })
    const last = state.draft[state.draft.length - 1]
    const previous = state.draft[state.draft.length - 2]
    if (last && previous) measure(context, view, previous, last)
  }

  // The rectangle the room tool is dragging out.
  if (state.rect) {
    const a = project(state.rect.from)
    const b = project(state.rect.to)
    context.strokeStyle = DRAFT
    context.lineWidth = 2
    context.setLineDash([6, 4])
    context.strokeRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y))
    context.setLineDash([])
    const width = Math.abs(state.rect.to.x - state.rect.from.x)
    const depth = Math.abs(state.rect.to.y - state.rect.from.y)
    label(context, `${width.toFixed(2)} × ${depth.toFixed(2)} m`, { x: Math.min(a.x, b.x) + 8, y: Math.min(a.y, b.y) - 10 }, DRAFT)
  }

  // What the cursor is locked to, named — a snap you cannot see is a snap you
  // cannot trust.
  if (state.snap && state.snap.kind !== 'free') {
    const at = project(state.snap.point)
    context.strokeStyle = SNAP
    context.lineWidth = 1.5
    if (state.snap.kind === 'endpoint') {
      context.strokeRect(at.x - 5, at.y - 5, 10, 10)
    } else {
      context.beginPath()
      context.arc(at.x, at.y, 5, 0, Math.PI * 2)
      context.stroke()
    }
    label(context, state.snap.kind, { x: at.x + 10, y: at.y + 12 }, SNAP)
  }

  // A selected wall's length, so what is there can be read as well as what is
  // being drawn.
  for (const path of chosen) {
    const limit = path.closed ? path.points.length : path.points.length - 1
    for (let index = 0; index < limit; index++) {
      const from = path.points[index]
      const to = path.points[(index + 1) % path.points.length]
      if (!from || !to) continue
      const length = Math.hypot(to.x - from.x, to.y - from.y)
      const mid = project({ x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 })
      label(context, `${length.toFixed(2)} m`, { x: mid.x + 8, y: mid.y - 8 }, SELECTED)
    }
  }

  label(context, `grid ${step < 1 ? `${step * 100} cm` : `${step} m`}`, { x: 12, y: view.height - 16 })
}
