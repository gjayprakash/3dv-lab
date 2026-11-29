import type { Point2D, WallPath } from '../../types'

/**
 * Where the plan sits on the canvas, and how big a metre is.
 *
 * Plan space is metres with y up; canvas space is CSS pixels with y down. The
 * editor keeps one transform between them so every tool, the grid and the
 * snapping all agree about what a pixel is worth — the thing a plan of a real
 * building cannot be vague about.
 */
export interface Viewport {
  /** Pixels per metre. */
  readonly scale: number
  /** The plan point under the middle of the canvas. */
  readonly centre: Point2D
  /** Canvas size in CSS pixels. */
  readonly width: number
  readonly height: number
}

/** Zoom bounds: a whole stadium, down to reading a 10 cm grid. */
export const MIN_SCALE = 2
export const MAX_SCALE = 400
/** Grid spacings offered, finest first. */
const GRID_STEPS = [0.1, 0.5, 1, 2, 5, 10] as const
/** A grid line closer than this is noise rather than a measure. */
const MIN_GRID_PX = 14

export function toScreen(view: Viewport, point: Point2D): Point2D {
  return {
    x: view.width / 2 + (point.x - view.centre.x) * view.scale,
    y: view.height / 2 - (point.y - view.centre.y) * view.scale,
  }
}

export function toPlan(view: Viewport, point: Point2D): Point2D {
  return {
    x: view.centre.x + (point.x - view.width / 2) / view.scale,
    y: view.centre.y - (point.y - view.height / 2) / view.scale,
  }
}

/**
 * The finest grid still worth drawing at this zoom.
 *
 * Coarse when zoomed out, stepping down to a tenth of a metre as the user
 * comes in. Always one of a handful of round numbers, because a grid of
 * 0.37 m measures nothing.
 */
export function gridSpacing(scale: number): number {
  for (const step of GRID_STEPS) {
    if (step * scale >= MIN_GRID_PX) return step
  }
  return GRID_STEPS[GRID_STEPS.length - 1] as number
}

/** The whole plan, centred, with a margin. Falls back to a sane empty view. */
export function fitTo(paths: readonly WallPath[], width: number, height: number, padding = 48): Viewport {
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const path of paths) {
    for (const point of path.points) {
      if (point.x < minX) minX = point.x
      if (point.x > maxX) maxX = point.x
      if (point.y < minY) minY = point.y
      if (point.y > maxY) maxY = point.y
    }
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
    return { scale: 24, centre: { x: 0, y: 0 }, width, height }
  }
  const spanX = Math.max(maxX - minX, 0.001)
  const spanY = Math.max(maxY - minY, 0.001)
  const usableW = Math.max(width - padding * 2, 1)
  const usableH = Math.max(height - padding * 2, 1)
  const scale = clampScale(Math.min(usableW / spanX, usableH / spanY))
  return { scale, centre: { x: (minX + maxX) / 2, y: (minY + maxY) / 2 }, width, height }
}

export function clampScale(scale: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale))
}

/**
 * Zooms about a point on screen, so whatever is under the cursor stays there.
 *
 * Anything else makes a wheel feel like it is fighting you.
 */
export function zoomAt(view: Viewport, factor: number, at: Point2D): Viewport {
  const scale = clampScale(view.scale * factor)
  if (scale === view.scale) return view
  const before = toPlan(view, at)
  const zoomed: Viewport = { ...view, scale }
  const after = toPlan(zoomed, at)
  return { ...zoomed, centre: { x: view.centre.x + (before.x - after.x), y: view.centre.y + (before.y - after.y) } }
}

/** Drags the plan under the cursor by a screen-space delta. */
export function panBy(view: Viewport, dxPx: number, dyPx: number): Viewport {
  return { ...view, centre: { x: view.centre.x - dxPx / view.scale, y: view.centre.y + dyPx / view.scale } }
}
