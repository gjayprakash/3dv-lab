import type { Point2D, WallPath } from '../types'
import { strokeWalls } from './plan/strokeWalls'

/**
 * Draws parsed wall paths as a small line drawing.
 *
 * The thumbnail is rendered from the *geometry*, not from the PDF page, because
 * the geometry is what a picked plan actually becomes. A busy architectural
 * drawing whose walls did not parse would still look convincing as a page
 * render and then extrude to nothing; here it looks as empty as it is.
 *
 * PNG rather than JPEG: these are hairline strokes on a flat ground, which JPEG
 * turns to mush, and a line drawing compresses far better losslessly anyway.
 */

/** Longest edge of the produced image, in pixels. */
const SIZE = 480
/** Blank border so strokes never touch the edge, in pixels. */
const PADDING = 14

const GROUND = '#0e1116'
const STROKE = '#f0b429'

/** One set of paths in one colour; a drawing is a stack of these. */
export interface PlanLayer {
  readonly paths: readonly WallPath[]
  readonly color: string
  /** Relative to the base stroke; removed walls are drawn thinner, added ones thicker. */
  readonly weight?: number
}

/** A mark at a plan point: a doorway, with its kind written beside it. */
export interface PlanMark {
  readonly at: Point2D
  readonly label: string
  readonly color: string
}

export function planThumbnail(paths: readonly WallPath[]): string {
  return drawPlan([{ paths, color: STROKE }], [], SIZE)
}

/**
 * Several layers on one ground, framed to their union.
 *
 * Shared by the library thumbnail (one layer) and the cleanup preview
 * (before, removed, added, openings), so both frame and stroke a plan the
 * same way and a preview looks like the thumbnail it will become.
 */
export function drawPlan(layers: readonly PlanLayer[], marks: readonly PlanMark[] = [], size = SIZE): string {
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d')

  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const layer of layers) {
    for (const path of layer.paths) {
      for (const point of path.points) {
        if (point.x < minX) minX = point.x
        if (point.x > maxX) maxX = point.x
        if (point.y < minY) minY = point.y
        if (point.y > maxY) maxY = point.y
      }
    }
  }

  // An empty or degenerate plan still needs a valid image, so fall through to a
  // plain ground rather than dividing by a zero extent.
  const hasExtent = Number.isFinite(minX) && maxX > minX && maxY > minY
  const planWidth = hasExtent ? maxX - minX : 1
  const planHeight = hasExtent ? maxY - minY : 1

  const inner = size - PADDING * 2
  const scale = inner / Math.max(planWidth, planHeight)
  canvas.width = Math.max(1, Math.round(planWidth * scale) + PADDING * 2)
  canvas.height = Math.max(1, Math.round(planHeight * scale) + PADDING * 2)

  if (!context) return canvas.toDataURL('image/png')

  context.fillStyle = GROUND
  context.fillRect(0, 0, canvas.width, canvas.height)
  if (!hasExtent) return canvas.toDataURL('image/png')

  // Thin enough to read a dense plan, never thinner than a pixel.
  const base = Math.max(1, size / 340)
  context.lineJoin = 'round'
  context.lineCap = 'round'

  // Plan space is Y-up and canvas space is Y-down, so y is flipped — the same
  // reflection the 3D scene applies when it maps (x, y) to (x, 0, -y).
  const toCanvasX = (x: number): number => PADDING + (x - minX) * scale
  const toCanvasY = (y: number): number => PADDING + (maxY - y) * scale

  const project = (point: Point2D): Point2D => ({ x: toCanvasX(point.x), y: toCanvasY(point.y) })
  for (const layer of layers) {
    strokeWalls(context, layer.paths, project, { color: layer.color, width: base * (layer.weight ?? 1) })
  }

  context.font = `600 ${Math.max(9, size / 44)}px system-ui, sans-serif`
  context.textBaseline = 'middle'
  for (const mark of marks) {
    const x = toCanvasX(mark.at.x)
    const y = toCanvasY(mark.at.y)
    context.fillStyle = mark.color
    context.beginPath()
    context.arc(x, y, base * 2.2, 0, Math.PI * 2)
    context.fill()
    context.fillText(mark.label, x + base * 4, y)
  }

  return canvas.toDataURL('image/png')
}
