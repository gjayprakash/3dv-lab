/**
 * Extracts wall polylines from a *vector* PDF floor plan.
 *
 * How pdf.js represents paths (v6)
 * --------------------------------
 * `page.getOperatorList()` does not emit one operator per `m`/`l`/`re`. The
 * worker flattens an entire path into a single `OPS.constructPath` whose
 * arguments are `[paintOp, [drawBuffer], minMax]`, where `drawBuffer` is a flat
 * numeric buffer of the internal `DrawOPS` encoding:
 *
 *   moveTo(0) x y | lineTo(1) x y | curveTo(2) x1 y1 x2 y2 x y
 *   quadraticCurveTo(3) x1 y1 x y | closePath(4)
 *
 * `re` (rectangle) is expanded by the worker into moveTo + 3x lineTo + closePath,
 * so rectangles need no special handling here. `DrawOPS` is internal to pdf.js
 * and not exported, hence the local mirror below; `OPS` *is* public and is
 * imported rather than hard-coded.
 *
 * Colours arrive already resolved: `setStrokeRGBColor` and friends carry a CSS
 * hex string, whatever colour space the PDF used.
 *
 * This file only reads the page — every painted path with the graphics state it
 * was painted in, and every run of text. Deciding which of those paths are
 * walls, where the doors are and what the drawing's scale is belongs to
 * `wallDetection.ts`.
 */
import { OPS, getDocument } from 'pdfjs-dist'
import type { PDFPageProxy } from 'pdfjs-dist'
import './pdfWorker'
import type { Matrix2D, ParsePdfOptions, ParseResult, Point2D, WallPath } from '../types'
import { detectWallsDetailed, type Box, type StyledPath, type TextLabel, type WallOutline } from './wallDetection'

/** Mirror of pdf.js's internal `DrawOPS` enum (src/shared/util.js). */
const DrawOp = {
  MoveTo: 0,
  LineTo: 1,
  CurveTo: 2,
  QuadraticCurveTo: 3,
  ClosePath: 4,
} as const

/**
 * Paint operators by what they show. `OPS.endPath` is in neither set: it
 * terminates clip-only paths, which are invisible and would otherwise appear
 * as spurious walls.
 */
const STROKES: ReadonlySet<number> = new Set<number>([
  OPS.stroke,
  OPS.closeStroke,
  OPS.fillStroke,
  OPS.eoFillStroke,
  OPS.closeFillStroke,
  OPS.closeEOFillStroke,
])
const FILLS: ReadonlySet<number> = new Set<number>([
  OPS.fill,
  OPS.eoFill,
  OPS.fillStroke,
  OPS.eoFillStroke,
  OPS.closeFillStroke,
  OPS.closeEOFillStroke,
])
/** Paint operators that close the path themselves (`s`, `b`, `b*`). */
const CLOSES: ReadonlySet<number> = new Set<number>([OPS.closeStroke, OPS.closeFillStroke, OPS.closeEOFillStroke])

const IDENTITY: Matrix2D = [1, 0, 0, 1, 0, 0]

/** Line segments used to approximate one Bezier curve. */
const CURVE_STEPS = 8

/** A drawing whose dimension labels put its longest side outside this range is misread; fall back to fitting. */
const PLAUSIBLE_METRES = { min: 3, max: 400 } as const

/** Long side of the page image a detailed parse renders: enough to read labels, small enough to send. */
const PAGE_IMAGE_SIZE = 1200

const DEFAULTS = {
  pageNumber: 1,
  fitSize: 20,
  wallHeight: 2.8,
  minSegmentLength: 0.15,
  includeCurves: false,
} as const

/** `m1 x m2`, matching pdf.js `Util.transform`: applies `m2` first, then `m1`. */
function multiply(m1: Matrix2D, m2: Matrix2D): Matrix2D {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ]
}

function apply(m: Matrix2D, x: number, y: number): Point2D {
  return { x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] }
}

/** How much a matrix scales lengths, for turning a line width into page units. */
function scaleOf(m: Matrix2D): number {
  return Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]))
}

function isMatrix2D(value: unknown): value is Matrix2D {
  return Array.isArray(value) && value.length === 6 && value.every((n) => typeof n === 'number')
}

/** The graphics state a path is painted with, as far as wall detection cares. */
interface GraphicsState {
  readonly ctm: Matrix2D
  readonly lineWidth: number
  readonly strokeLuminance: number
  readonly fillLuminance: number
  readonly dashed: boolean
}

const INITIAL_STATE: GraphicsState = {
  ctm: IDENTITY,
  lineWidth: 1,
  strokeLuminance: 0,
  fillLuminance: 0,
  dashed: false,
}

function luminance(r: number, g: number, b: number): number {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255
}

/**
 * Relative luminance of a colour operator's arguments. pdf.js hands over a
 * hex string; older encodings (a gray level, an RGB triple) are read too.
 * Anything unreadable — a pattern, a separation — is taken as ink, which is
 * the conservative reading for a wall detector.
 */
function luminanceOf(args: unknown): number {
  const value = Array.isArray(args) && args.length === 1 ? args[0] : args
  if (typeof value === 'string') {
    const match = /^#([0-9a-f]{6})$/i.exec(value)
    if (!match) return 0
    const n = Number.parseInt(match[1] as string, 16)
    return luminance((n >> 16) & 255, (n >> 8) & 255, n & 255)
  }
  if (typeof value === 'number') return Math.min(1, Math.max(0, value))
  if (Array.isArray(value) && value.length >= 3 && value.every((n) => typeof n === 'number')) {
    const [r, g, b] = value as number[]
    const factor = value.some((n) => n > 1) ? 1 : 255
    return luminance((r as number) * factor, (g as number) * factor, (b as number) * factor)
  }
  return 0
}

function isDashed(args: unknown): boolean {
  const pattern = Array.isArray(args) ? args[0] : undefined
  return Array.isArray(pattern) && pattern.some((n) => typeof n === 'number' && n > 0)
}

/** A subpath in PDF user space, before scaling into metres. */
interface RawPath {
  points: Point2D[]
  closed: boolean
  curved: boolean
}

function cubicAt(p0: Point2D, p1: Point2D, p2: Point2D, p3: Point2D, t: number): Point2D {
  const u = 1 - t
  const a = u * u * u
  const b = 3 * u * u * t
  const c = 3 * u * t * t
  const d = t * t * t
  return {
    x: a * p0.x + b * p1.x + c * p2.x + d * p3.x,
    y: a * p0.y + b * p1.y + c * p2.y + d * p3.y,
  }
}

/**
 * Decodes one `DrawOPS` buffer into subpaths, transformed by the CTM. Curves
 * are flattened and the subpath marked `curved`, so the detector can tell a
 * door swing or a table from a wall without losing where either sits.
 */
function decodeDrawBuffer(buffer: ArrayLike<number>, ctm: Matrix2D, out: RawPath[]): void {
  let current: Point2D[] = []
  let curved = false
  let subpathStart: Point2D | null = null

  const flush = (closed: boolean): void => {
    if (current.length >= 2) out.push({ points: current, closed, curved })
    current = []
    curved = false
  }
  const last = (): Point2D | null => current[current.length - 1] ?? null

  let i = 0
  const n = buffer.length
  while (i < n) {
    const op = buffer[i++]
    switch (op) {
      case DrawOp.MoveTo: {
        if (i + 2 > n) return
        flush(false)
        const p = apply(ctm, buffer[i++] as number, buffer[i++] as number)
        current = [p]
        subpathStart = p
        break
      }
      case DrawOp.LineTo: {
        if (i + 2 > n) return
        current.push(apply(ctm, buffer[i++] as number, buffer[i++] as number))
        break
      }
      case DrawOp.CurveTo:
      case DrawOp.QuadraticCurveTo: {
        const argc = op === DrawOp.CurveTo ? 6 : 4
        if (i + argc > n) return
        const raw: Point2D[] = []
        for (let k = 0; k < argc; k += 2) raw.push(apply(ctm, buffer[i + k] as number, buffer[i + k + 1] as number))
        i += argc
        const end = raw[raw.length - 1]
        if (!end) return

        const from = last()
        if (!from) {
          current = [end]
          subpathStart = end
          break
        }
        // Raise a quadratic to its equivalent cubic so one sampler covers both.
        const [c1, c2] =
          op === DrawOp.CurveTo
            ? [raw[0] as Point2D, raw[1] as Point2D]
            : [
                { x: from.x + (2 / 3) * ((raw[0] as Point2D).x - from.x), y: from.y + (2 / 3) * ((raw[0] as Point2D).y - from.y) },
                { x: end.x + (2 / 3) * ((raw[0] as Point2D).x - end.x), y: end.y + (2 / 3) * ((raw[0] as Point2D).y - end.y) },
              ]
        for (let s = 1; s <= CURVE_STEPS; s++) current.push(cubicAt(from, c1, c2, end, s / CURVE_STEPS))
        curved = true
        break
      }
      case DrawOp.ClosePath: {
        if (current.length >= 2) out.push({ points: current, closed: true, curved })
        // The current point returns to the subpath start after `h`.
        current = subpathStart ? [subpathStart] : []
        curved = false
        break
      }
      default:
        // Unknown opcode: the buffer can no longer be walked safely.
        flush(false)
        return
    }
  }
  flush(false)
}

function distance(a: Point2D, b: Point2D): number {
  return Math.hypot(b.x - a.x, b.y - a.y)
}

/** Drops duplicate and collinear vertices; both are abundant in exported CAD. */
function simplify(points: readonly Point2D[], epsilon: number): Point2D[] {
  const deduped: Point2D[] = []
  for (const p of points) {
    const prev = deduped[deduped.length - 1]
    if (!prev || distance(prev, p) > epsilon) deduped.push(p)
  }
  if (deduped.length < 3) return deduped

  const out: Point2D[] = [deduped[0] as Point2D]
  for (let i = 1; i < deduped.length - 1; i++) {
    const a = out[out.length - 1] as Point2D
    const b = deduped[i] as Point2D
    const c = deduped[i + 1] as Point2D
    // Perpendicular distance of b from line a->c, via the triangle's area.
    const cross = Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x))
    const base = distance(a, c)
    if (base < epsilon || cross / base > epsilon) out.push(b)
  }
  out.push(deduped[deduped.length - 1] as Point2D)
  return out
}

function pathLength(points: readonly Point2D[], closed: boolean): number {
  let total = 0
  for (let i = 1; i < points.length; i++) total += distance(points[i - 1] as Point2D, points[i] as Point2D)
  if (closed && points.length > 2) total += distance(points[points.length - 1] as Point2D, points[0] as Point2D)
  return total
}

/** Stable key for de-duplicating strokes drawn twice (common in CAD exports). */
function pathKey(points: readonly Point2D[]): string {
  return points.map((p) => `${p.x.toFixed(3)},${p.y.toFixed(3)}`).join(';')
}

function toArrayBuffer(source: File | ArrayBuffer | Uint8Array): Promise<ArrayBuffer> | ArrayBuffer {
  if (source instanceof ArrayBuffer) return source
  if (source instanceof Uint8Array) {
    return source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength) as ArrayBuffer
  }
  return source.arrayBuffer()
}

/**
 * Every painted path on the page with the state it was painted in. The CTM,
 * line width, colours and dash pattern are tracked through `q`/`Q`, `gs` and
 * inlined form XObjects, so a room drawn inside a transformed group lands in
 * the right place at the right weight.
 */
function collectPaths(fnArray: readonly number[], argsArray: readonly unknown[]): StyledPath[] {
  const out: StyledPath[] = []
  let state = INITIAL_STATE
  const stack: GraphicsState[] = []

  for (let i = 0; i < fnArray.length; i++) {
    const args = argsArray[i]
    switch (fnArray[i]) {
      case OPS.save:
        stack.push(state)
        break
      case OPS.restore:
        state = stack.pop() ?? INITIAL_STATE
        break
      case OPS.transform:
        if (isMatrix2D(args)) state = { ...state, ctm: multiply(state.ctm, args) }
        break
      case OPS.paintFormXObjectBegin: {
        // Form XObjects are inlined into the operator list with their own
        // matrix; push it so nested geometry lands in the right place.
        stack.push(state)
        const m: unknown = Array.isArray(args) ? args[0] : undefined
        if (isMatrix2D(m)) state = { ...state, ctm: multiply(state.ctm, m) }
        break
      }
      case OPS.paintFormXObjectEnd:
        state = stack.pop() ?? INITIAL_STATE
        break
      case OPS.setLineWidth: {
        const width: unknown = Array.isArray(args) ? args[0] : undefined
        if (typeof width === 'number') state = { ...state, lineWidth: width }
        break
      }
      case OPS.setDash:
        state = { ...state, dashed: isDashed(args) }
        break
      case OPS.setStrokeRGBColor:
      case OPS.setStrokeGray:
      case OPS.setStrokeCMYKColor:
      case OPS.setStrokeColor:
      case OPS.setStrokeColorN:
        state = { ...state, strokeLuminance: luminanceOf(args) }
        break
      case OPS.setFillRGBColor:
      case OPS.setFillGray:
      case OPS.setFillCMYKColor:
      case OPS.setFillColor:
      case OPS.setFillColorN:
        state = { ...state, fillLuminance: luminanceOf(args) }
        break
      case OPS.setGState: {
        // An ExtGState can carry the line width and dash pattern as well.
        const entries: unknown = Array.isArray(args) ? args[0] : undefined
        if (!Array.isArray(entries)) break
        for (const entry of entries) {
          if (!Array.isArray(entry)) continue
          const [key, value] = entry as [unknown, unknown]
          if (key === 'LW' && typeof value === 'number') state = { ...state, lineWidth: value }
          if (key === 'D') state = { ...state, dashed: isDashed(value) }
        }
        break
      }
      case OPS.constructPath: {
        if (!Array.isArray(args)) break
        const paintOp: unknown = args[0]
        const data: unknown = args[1]
        if (typeof paintOp !== 'number') break
        const stroked = STROKES.has(paintOp)
        const filled = FILLS.has(paintOp)
        if (!stroked && !filled) break
        const buffer: unknown = Array.isArray(data) ? data[0] : undefined
        if (!buffer || typeof (buffer as ArrayLike<number>).length !== 'number') break

        const raw: RawPath[] = []
        decodeDrawBuffer(buffer as ArrayLike<number>, state.ctm, raw)
        const tail = raw[raw.length - 1]
        if (tail && CLOSES.has(paintOp) && tail.points.length > 2) tail.closed = true
        for (const path of raw) {
          out.push({
            points: path.points,
            closed: path.closed,
            curved: path.curved,
            stroked,
            filled,
            lineWidth: state.lineWidth * scaleOf(state.ctm),
            strokeLuminance: state.strokeLuminance,
            fillLuminance: state.fillLuminance,
            dashed: state.dashed,
          })
        }
        break
      }
      default:
        break
    }
  }
  return out
}

/**
 * Parses a vector PDF into wall paths in plan space (metres, Y-up, centred on
 * the building).
 *
 * Scale, in order of trust: `metersPerUnit` when the caller knows the drawing
 * scale; the drawing's own dimension labels when it carries them; otherwise the
 * building is fitted so its longest side spans `fitSize` metres, which yields a
 * usable, walkable room from an unknown source without guessing at a paper
 * scale the PDF does not record.
 */
export async function parseFloorPlanPdf(
  source: File | ArrayBuffer | Uint8Array,
  options: ParsePdfOptions = {},
): Promise<ParseResult> {
  const pageNumber = options.pageNumber ?? DEFAULTS.pageNumber
  const fitSize = options.fitSize ?? DEFAULTS.fitSize
  const wallHeight = options.wallHeight ?? DEFAULTS.wallHeight
  const minSegmentLength = options.minSegmentLength ?? DEFAULTS.minSegmentLength
  const includeCurves = options.includeCurves ?? DEFAULTS.includeCurves
  const detailed = options.detailed === true

  const data = await toArrayBuffer(source)
  // `destroy()` lives on the loading task, not the document proxy; keep the task
  // around so the worker is always torn down, even when parsing throws.
  const loadingTask = getDocument({ data })
  const doc = await loadingTask.promise

  try {
    if (pageNumber < 1 || pageNumber > doc.numPages) {
      throw new RangeError(`Page ${pageNumber} is out of range (document has ${doc.numPages}).`)
    }
    const page = await doc.getPage(pageNumber)
    const { fnArray, argsArray } = await page.getOperatorList()
    const painted = collectPaths(fnArray, argsArray)

    // Text runs, centred, for the dimension labels among them. Positions come
    // in the same user space as the paths.
    const labels: TextLabel[] = []
    const content = await page.getTextContent()
    for (const item of content.items) {
      if (!('str' in item) || item.str.trim() === '') continue
      const [a, b, c, d, e, f] = item.transform as number[]
      const run = Math.hypot(a as number, b as number) || 1
      const height = Math.hypot(c as number, d as number) || item.height || 1
      labels.push({
        text: item.str,
        x: (e as number) + ((a as number) / run) * (item.width / 2) + ((c as number) / height) * (height / 2),
        y: (f as number) + ((b as number) / run) * (item.width / 2) + ((d as number) / height) * (height / 2),
        height,
      })
    }

    // Rendered before cleanup, which releases what the render needs.
    const image = detailed ? await renderPage(page) : null
    page.cleanup()

    // Only what the page shows: the view box clips off-page strokes.
    const view: unknown = page.view
    const pageBox: Box | undefined =
      Array.isArray(view) && view.length === 4 && view.every((n) => typeof n === 'number')
        ? { minX: Math.min(view[0], view[2]), minY: Math.min(view[1], view[3]), maxX: Math.max(view[0], view[2]), maxY: Math.max(view[1], view[3]) }
        : undefined
    const detected = detectWallsDetailed(painted, labels, { includeCurves, ...(pageBox ? { page: pageBox } : {}) })
    const detail: Pick<ParseResult, 'detection' | 'pageImage' | 'pageTransform'> = detailed
      ? { detection: detected, ...(image ? { pageImage: image.dataUrl, pageTransform: image.transform } : {}) }
      : {}
    const empty: ParseResult = { paths: [], pageCount: doc.numPages, size: { width: 0, depth: 0 }, scale: 0, ...detail }
    if (painted.length === 0) return empty

    const box = detected.envelope
    if (!box || detected.walls.length === 0) return empty

    // --- Normalise into metres, centred on the building ---------------------
    const spanX = box.maxX - box.minX
    const spanY = box.maxY - box.minY
    const longest = Math.max(spanX, spanY)
    let scale: number
    let scaleSource: NonNullable<ParseResult['scaleSource']>
    if (options.metersPerUnit !== undefined) {
      scale = options.metersPerUnit
      scaleSource = 'given'
    } else if (
      detected.metersPerUnit !== null &&
      longest * detected.metersPerUnit >= PLAUSIBLE_METRES.min &&
      longest * detected.metersPerUnit <= PLAUSIBLE_METRES.max
    ) {
      scale = detected.metersPerUnit
      scaleSource = 'dimensions'
    } else {
      scale = longest > 0 ? fitSize / longest : 1
      scaleSource = 'fit'
    }
    return {
      paths: toWallPaths(detected.walls, box, scale, { wallHeight, minSegmentLength }),
      pageCount: doc.numPages,
      size: { width: spanX * scale, depth: spanY * scale },
      scale,
      scaleSource,
      openings: detected.openings,
      ...detail,
    }
  } finally {
    await loadingTask.destroy()
  }
}

export interface WallPathOptions {
  readonly wallHeight: number
  readonly minSegmentLength: number
}

/**
 * Page-unit outlines into plan-space wall paths: scaled, centred on `box`,
 * simplified and de-duplicated.
 *
 * Exported so a plan cleaned after the parse — walls dropped, openings cut —
 * lands in exactly the coordinates the raw parse would have given it: same
 * box, same scale. Only then do "original" and "cleaned" line up.
 */
export function toWallPaths(
  outlines: readonly WallOutline[],
  box: Box,
  scale: number,
  options: WallPathOptions,
): WallPath[] {
  const cx = (box.minX + box.maxX) / 2
  const cy = (box.minY + box.maxY) / 2
  const epsilon = Math.max(options.minSegmentLength / 10, 1e-4)
  const seen = new Set<string>()
  const paths: WallPath[] = []

  for (const entry of outlines) {
    const scaled = entry.points.map<Point2D>((p) => ({ x: (p.x - cx) * scale, y: (p.y - cy) * scale }))
    const points = simplify(scaled, epsilon)
    if (points.length < 2) continue
    if (pathLength(points, entry.closed) < options.minSegmentLength) continue

    const key = pathKey(points)
    if (seen.has(key)) continue
    seen.add(key)

    paths.push({
      id: `wall-${paths.length}`,
      points,
      height: options.wallHeight,
      closed: entry.closed && points.length > 2,
    })
  }
  return paths
}

/**
 * Page 1 as a PNG, the way `moodBoard.ts` renders a board. Browser only: in
 * Node there is no canvas, and the geometry is all the tests need.
 */
async function renderPage(page: PDFPageProxy): Promise<{ dataUrl: string; transform: Matrix2D } | null> {
  if (typeof document === 'undefined') return null
  const base = page.getViewport({ scale: 1 })
  const viewport = page.getViewport({ scale: PAGE_IMAGE_SIZE / Math.max(base.width, base.height) })
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.floor(viewport.width))
  canvas.height = Math.max(1, Math.floor(viewport.height))
  const context = canvas.getContext('2d')
  if (!context) return null
  // PDFs paint no background of their own.
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  await page.render({ canvas, canvasContext: context, viewport }).promise
  const transform: unknown = viewport.transform
  return { dataUrl: canvas.toDataURL('image/png'), transform: isMatrix2D(transform) ? transform : IDENTITY }
}
