import type { Point2D, WallPath } from '../../types'

/**
 * Strokes wall paths onto a 2D context.
 *
 * Pulled out of `planThumbnail.drawPlan` so the thumbnail, the cleanup preview
 * and the editor all lay a wall down the same way. They cannot share the whole
 * of `drawPlan`: it renders once to an offscreen canvas and hands back a PNG
 * data URL, which is right for a thumbnail and impossible for an editor that
 * redraws while the pointer moves. So the *stroking* is shared and the framing
 * is not — `drawPlan` frames to the plan's extent, the editor to wherever the
 * user has panned to.
 *
 * `project` maps a plan point to canvas pixels, which is also where the y flip
 * lives: plan space is y-up and canvas space is y-down.
 */
export function strokeWalls(
  context: CanvasRenderingContext2D,
  paths: readonly WallPath[],
  project: (point: Point2D) => Point2D,
  style: { readonly color: string; readonly width: number },
): void {
  context.strokeStyle = style.color
  context.lineWidth = style.width
  context.lineJoin = 'round'
  context.lineCap = 'round'
  for (const path of paths) {
    const [first, ...rest] = path.points
    if (!first) continue
    const start = project(first)
    context.beginPath()
    context.moveTo(start.x, start.y)
    for (const point of rest) {
      const at = project(point)
      context.lineTo(at.x, at.y)
    }
    if (path.closed) context.closePath()
    context.stroke()
  }
}
