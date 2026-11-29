import type { Matrix2D, Point2D } from '../../types'
import type { WallCandidate } from '../wallDetection'

/**
 * The page with every candidate drawn on it, numbered.
 *
 * This is how the model is told which path is which: it cannot be handed
 * coordinates it could act on, so it is handed a picture in which each
 * candidate carries the number it will be asked about. The page itself is
 * faded so the coloured strokes read over the drawing, kept candidates in
 * teal and rejected ones in orange, so the model also sees the detector's
 * opinion and only has to say where it disagrees.
 */

const KEPT = '#14b8a6'
const REJECTED = '#f97316'
const PILL = 'rgba(15, 23, 42, 0.85)'
const PAGE_ALPHA = 0.4

function apply(m: Matrix2D, p: Point2D): Point2D {
  return { x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] }
}

/** The point halfway along a polyline by length; where the number sits. */
function midpoint(points: readonly Point2D[], closed: boolean): Point2D {
  const count = points.length
  const limit = closed ? count : count - 1
  let total = 0
  for (let i = 0; i < limit; i++) {
    const a = points[i] as Point2D
    const b = points[(i + 1) % count] as Point2D
    total += Math.hypot(b.x - a.x, b.y - a.y)
  }
  let remaining = total / 2
  for (let i = 0; i < limit; i++) {
    const a = points[i] as Point2D
    const b = points[(i + 1) % count] as Point2D
    const length = Math.hypot(b.x - a.x, b.y - a.y)
    if (remaining <= length || i === limit - 1) {
      const t = length > 0 ? remaining / length : 0
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
    }
    remaining -= length
  }
  return points[0] ?? { x: 0, y: 0 }
}

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('Could not load the page image.'))
    image.src = dataUrl
  })
}

export async function renderCandidateOverlay(
  pageImage: string,
  candidates: readonly WallCandidate[],
  transform: Matrix2D,
): Promise<string> {
  const page = await loadImage(pageImage)
  const canvas = document.createElement('canvas')
  canvas.width = page.naturalWidth
  canvas.height = page.naturalHeight
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Could not acquire a 2D canvas context.')

  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.globalAlpha = PAGE_ALPHA
  context.drawImage(page, 0, 0)
  context.globalAlpha = 1

  context.lineWidth = 2
  context.lineJoin = 'round'
  context.lineCap = 'round'
  for (const candidate of candidates) {
    if (candidate.points.length < 2) continue
    const [first, ...rest] = candidate.points.map((p) => apply(transform, p))
    if (!first) continue
    context.strokeStyle = candidate.kept ? KEPT : REJECTED
    context.beginPath()
    context.moveTo(first.x, first.y)
    for (const point of rest) context.lineTo(point.x, point.y)
    if (candidate.closed) context.closePath()
    context.stroke()
  }

  // Numbers last, over every stroke.
  context.font = '600 10px system-ui, sans-serif'
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  for (const candidate of candidates) {
    if (candidate.points.length < 2) continue
    const centre = apply(transform, midpoint(candidate.points, candidate.closed))
    const label = String(candidate.id)
    const width = context.measureText(label).width + 8
    context.fillStyle = PILL
    context.beginPath()
    context.roundRect(centre.x - width / 2, centre.y - 7, width, 14, 4)
    context.fill()
    context.fillStyle = '#ffffff'
    context.fillText(label, centre.x, centre.y + 0.5)
  }

  return canvas.toDataURL('image/png')
}
