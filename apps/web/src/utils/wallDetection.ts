import type { Point2D } from '../types'

/**
 * Sorts the painted paths of a floor-plan page into walls and everything else.
 *
 * A drawn plan is mostly not walls. It carries a title, a legend, dimension
 * lines with their ticks, room labels, a north arrow, the stage, the tables and
 * chairs, potted plants, door swings — and extruding all of that produces a
 * building of boxes nobody drew. What a reader does without thinking is done
 * here in four deterministic steps, none of which needs the drawing's scale:
 *
 * 1. **Weight.** Walls are the heaviest lines on the sheet. The dominant heavy
 *    width, weighted by length, is the wall width; strokes near it *seed* the
 *    wall network.
 * 2. **Attachment.** A line is a wall only if it touches the network —
 *    directly, or through other walls. Thin partitions that meet the outer wall
 *    join; a stage, a table, a plant, a counter floating in a room does not.
 *    Collinear pieces a doorway apart count as touching, so a wall drawn in two
 *    halves is still one wall. The network with the most seed length is the
 *    building; its seeds' extents are the envelope, and anything reaching
 *    outside it — dimension lines hung off the corners — is annotation.
 *    Thin walls are then snapped onto the heavy ones they nearly meet, and a
 *    stretch drawn twice (a room outline along the outer wall) is kept once.
 * 3. **Doors.** Two conventions mark a doorway: a stroke in the paper colour
 *    painted over the wall (the drawing erasing it), or a swing arc whose hinge
 *    sits on the wall. Both cut an opening out of the wall, and the leaf and
 *    threshold lines drawn inside the opening go with it.
 * 4. **Scale.** Dimension labels ("24.00 m") name the length of the line they
 *    sit beside. Each label paired with its nearest annotation line gives a
 *    metres-per-unit estimate; when enough agree, that is the scale.
 *
 * Two things are settled before any of that, because they would poison it:
 * paths drawn off the page (a legend a generator parked outside the sheet) are
 * never walls, since they are not in the print; and dimension lines are
 * recognised by the label that names their length and taken out with their
 * ticks, arrowheads and extension lines — an extension line touches the wall
 * it measures, and would otherwise drag the whole measurement into the
 * network as walls. And a stub — a straight heavy stroke with a free end —
 * never sets the envelope: a line that leaves the outline and ends in nothing
 * is a leader to a note, and taken at its word it would widen the building to
 * whatever it points at.
 *
 * Everything is in page units; the caller scales the result into metres.
 */

export interface StyledPath {
  readonly points: readonly Point2D[]
  readonly closed: boolean
  /** Contained curve segments, already flattened into `points`. */
  readonly curved: boolean
  readonly stroked: boolean
  readonly filled: boolean
  /** Stroke width in page units, after the CTM. */
  readonly lineWidth: number
  /** Relative luminance, 0 (ink) to 1 (paper), of the stroke and fill colours. */
  readonly strokeLuminance: number
  readonly fillLuminance: number
  readonly dashed: boolean
}

export interface TextLabel {
  readonly text: string
  /** Centre of the run, in page units. */
  readonly x: number
  readonly y: number
  /** Font size, in page units. */
  readonly height: number
}

export interface WallOutline {
  readonly points: readonly Point2D[]
  readonly closed: boolean
}

export interface Box {
  readonly minX: number
  readonly minY: number
  readonly maxX: number
  readonly maxY: number
}

export interface DetectedWalls {
  readonly walls: readonly WallOutline[]
  /** Extents of the walls in page units, or null when the page has none. */
  readonly envelope: Box | null
  /** Metres per page unit read from dimension labels, or null when none agree. */
  readonly metersPerUnit: number | null
  /** Door openings cut out of the walls. */
  readonly openings: number
}

export interface DetectOptions {
  /** Let curved strokes be walls too; door swings are still recognised and removed. */
  readonly includeCurves?: boolean
  /** The page's box in page units; anything drawn outside it is not in the print. */
  readonly page?: Box
}

export type RejectReason =
  | 'floating'
  | 'outside-envelope'
  | 'off-page'
  | 'dimension'
  | 'paper'
  | 'dashed'
  | 'curved'
  | 'door-leaf'
  | 'short'
  | 'duplicate'

/**
 * Reasons a second opinion may not overrule: the path is not in the print, is
 * not ink, or is a measurement of the drawing rather than part of it.
 */
export const FINAL_REJECTIONS: ReadonlySet<RejectReason> = new Set<RejectReason>(['off-page', 'dimension', 'paper', 'dashed'])

/**
 * One painted path and what the detector made of it.
 *
 * Kept for every input path, not only the walls: a second opinion — a person,
 * or a model shown the page — can only overrule the detector if it can see
 * what was rejected and why. Ids are indices into the input, so they are stable
 * for one parse and meaningless across two.
 */
export interface WallCandidate {
  readonly id: number
  /** Page units, as painted. */
  readonly points: readonly Point2D[]
  readonly closed: boolean
  readonly curved: boolean
  readonly lengthUnits: number
  readonly bbox: Box
  /** Relative to the detected wall width: heavy strokes seed the network. */
  readonly widthClass: 'heavy' | 'medium' | 'thin'
  /** Touched the winning network, directly or through other paths. */
  readonly attached: boolean
  readonly insideEnvelope: boolean
  /** What the deterministic detector decided. */
  readonly kept: boolean
  readonly rejectReason?: RejectReason
  /** The nearest text run within four text heights, if any: a room name, a dimension. */
  readonly nearestText?: string
}

export interface DetailedDetection extends DetectedWalls {
  readonly candidates: readonly WallCandidate[]
  readonly labels: readonly TextLabel[]
  /** Which candidate ids (in order) each output wall was built from. */
  readonly wallSources: readonly (readonly number[])[]
}

/** Strokes at least this light are the paper showing through: an erased doorway, not a wall. */
const PAPER_LUMINANCE = 0.85
/** A filled shape with no stroke is a wall body only when it is this dark. */
const BODY_LUMINANCE = 0.5
/** A width class must carry this share of all stroke length before it can set the wall width. */
const WIDTH_SHARE = 0.05
/** Strokes at least this fraction of the wall width seed the network. */
const SEED_WIDTH_RATIO = 0.7
/** Touch tolerance as a fraction of the envelope's longer side. */
const TOLERANCE_RATIO = 0.006
/** Collinear wall pieces up to this fraction of the envelope apart are one wall with a doorway. */
const DOORWAY_RATIO = 0.1
/** Door-swing radii, as fractions of the envelope's longer side. */
const DOOR_RADIUS_MIN = 0.01
const DOOR_RADIUS_MAX = 0.12
/** A door swings between roughly a quarter and a half turn. */
const SWEEP_MIN = Math.PI / 3
const SWEEP_MAX = Math.PI * 1.15
/** How far off its circle a sampled point may sit, relative to the radius. */
const ARC_FIT = 0.08
/** Directions within this sine of each other are parallel. */
const PARALLEL = 0.05
/** How far, in text heights, a dimension label may sit from its line. */
const LABEL_REACH = 4
/** Scale estimates within this fraction of the median agree with it. */
const SCALE_AGREEMENT = 0.1
/** A dimension line's ticks and arrowheads are at most this many label heights long. */
const DIMENSION_TICK = 3
/** Directions whose unit dot product is below this are perpendicular. */
const PERPENDICULAR = 0.3
const UNITS: Readonly<Record<string, number>> = { m: 1, cm: 0.01, mm: 0.001 }

export interface Segment {
  readonly a: Point2D
  readonly b: Point2D
}

/** A parameter interval of a segment, `0` at `a` and `1` at `b`. */
export type Interval = readonly [number, number]

// ---------------------------------------------------------------- geometry --

export const distance = (a: Point2D, b: Point2D): number => Math.hypot(b.x - a.x, b.y - a.y)
const lerp = (a: Point2D, b: Point2D, t: number): Point2D => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
const clamp01 = (t: number): number => Math.min(1, Math.max(0, t))

export function segmentsOf(path: WallOutline): Segment[] {
  const out: Segment[] = []
  const count = path.points.length
  const limit = path.closed ? count : count - 1
  for (let i = 0; i < limit; i++) {
    const a = path.points[i]
    const b = path.points[(i + 1) % count]
    if (a && b) out.push({ a, b })
  }
  return out
}

/** Parameter along `s` of the foot of the perpendicular from `p`, unclamped. */
export function projectOnto(p: Point2D, s: Segment): number {
  const dx = s.b.x - s.a.x
  const dy = s.b.y - s.a.y
  const length2 = dx * dx + dy * dy
  if (length2 === 0) return 0
  return ((p.x - s.a.x) * dx + (p.y - s.a.y) * dy) / length2
}

/** Distance from `p` to the infinite line through `s`. */
export function lineDistance(p: Point2D, s: Segment): number {
  const length = distance(s.a, s.b)
  if (length === 0) return distance(p, s.a)
  return Math.abs((s.b.x - s.a.x) * (s.a.y - p.y) - (s.a.x - p.x) * (s.b.y - s.a.y)) / length
}

export function segmentDistance(p: Point2D, s: Segment): number {
  return distance(p, lerp(s.a, s.b, clamp01(projectOnto(p, s))))
}

function polylineDistance(p: Point2D, segments: readonly Segment[]): number {
  let best = Infinity
  for (const s of segments) {
    const d = segmentDistance(p, s)
    if (d < best) best = d
  }
  return best
}

export function pathLength(path: WallOutline): number {
  return segmentsOf(path).reduce((sum, s) => sum + distance(s.a, s.b), 0)
}

export function bboxOf(paths: readonly WallOutline[]): Box | null {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const path of paths) {
    for (const p of path.points) {
      if (p.x < minX) minX = p.x
      if (p.x > maxX) maxX = p.x
      if (p.y < minY) minY = p.y
      if (p.y > maxY) maxY = p.y
    }
  }
  return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null
}

function longerSide(box: Box): number {
  return Math.max(box.maxX - box.minX, box.maxY - box.minY)
}

function inflate(box: Box, by: number): Box {
  return { minX: box.minX - by, minY: box.minY - by, maxX: box.maxX + by, maxY: box.maxY + by }
}

function overlaps(a: Box, b: Box): boolean {
  return a.minX <= b.maxX && b.minX <= a.maxX && a.minY <= b.maxY && b.minY <= a.maxY
}

function within(path: WallOutline, box: Box): boolean {
  return path.points.every((p) => p.x >= box.minX && p.x <= box.maxX && p.y >= box.minY && p.y <= box.maxY)
}

/** Unit direction of a segment, or null for a degenerate one. */
function directionOf(s: Segment): Point2D | null {
  const length = distance(s.a, s.b)
  if (length === 0) return null
  return { x: (s.b.x - s.a.x) / length, y: (s.b.y - s.a.y) / length }
}

// -------------------------------------------------------------- candidates --

/** Why a path cannot be a wall before anything is measured, or null when it can. */
function rejectionOf(path: StyledPath, includeCurves: boolean): RejectReason | null {
  if (path.points.length < 2 || pathLength(path) <= 0) return 'short'
  if (path.dashed) return 'dashed'
  if (path.curved && !includeCurves) return 'curved'
  if (path.stroked) return path.strokeLuminance < PAPER_LUMINANCE ? null : 'paper'
  return path.filled && path.closed && path.fillLuminance < BODY_LUMINANCE ? null : 'paper'
}

/** A filled wall body — no stroke, dark fill — stands in for a heavy stroke. */
function isBody(path: StyledPath): boolean {
  return !path.stroked && path.filled
}

/**
 * The heaviest stroke width that carries a real share of the drawing.
 *
 * Length-weighted so one fat decorative line cannot outvote the walls, and
 * share-gated so the answer is never a width used for a single flourish.
 */
function wallWidthOf(strokes: readonly StyledPath[]): number {
  const byWidth = new Map<number, number>()
  let total = 0
  for (const path of strokes) {
    const width = Math.round(path.lineWidth * 100) / 100
    const length = pathLength(path)
    byWidth.set(width, (byWidth.get(width) ?? 0) + length)
    total += length
  }
  let best = 0
  for (const [width, length] of byWidth) {
    if (length >= total * WIDTH_SHARE && width > best) best = width
  }
  if (best === 0) for (const width of byWidth.keys()) if (width > best) best = width
  return best
}

// -------------------------------------------------------------- attachment --

/** Each end of an open polyline with the segment it ends. */
function endsOf(path: WallOutline, segments: readonly Segment[]): [Point2D, Segment][] {
  const first = path.points[0]
  const last = path.points[path.points.length - 1]
  const head = segments[0]
  const tail = segments[segments.length - 1]
  const out: [Point2D, Segment][] = []
  if (first && head) out.push([first, head])
  if (last && tail) out.push([last, tail])
  return out
}

/**
 * Whether two paths touch: a vertex of one lies on the other, or their ends
 * continue each other across a doorway-sized gap along the same line.
 */
function touches(a: WallOutline, b: WallOutline, tolerance: number, doorway: number): boolean {
  const segmentsA = segmentsOf(a)
  const segmentsB = segmentsOf(b)
  for (const p of a.points) if (polylineDistance(p, segmentsB) <= tolerance) return true
  for (const p of b.points) if (polylineDistance(p, segmentsA) <= tolerance) return true

  if (a.closed || b.closed) return false
  for (const [end, endSegment] of endsOf(a, segmentsA)) {
    const d = directionOf(endSegment)
    if (!d) continue
    for (const [other, otherSegment] of endsOf(b, segmentsB)) {
      const e = directionOf(otherSegment)
      if (!e) continue
      if (distance(end, other) > doorway) continue
      if (Math.abs(d.x * e.y - d.y * e.x) > PARALLEL) continue
      if (lineDistance(other, endSegment) > tolerance) continue
      return true
    }
  }
  return false
}

class Components {
  private readonly parent: number[]

  constructor(size: number) {
    this.parent = Array.from({ length: size }, (_, i) => i)
  }

  find(i: number): number {
    let root = i
    while (this.parent[root] !== root) root = this.parent[root] as number
    while (this.parent[i] !== root) {
      const next = this.parent[i] as number
      this.parent[i] = root
      i = next
    }
    return root
  }

  union(a: number, b: number): void {
    const ra = this.find(a)
    const rb = this.find(b)
    if (ra !== rb) this.parent[ra] = rb
  }
}

// ----------------------------------------------------------------- cutting --

/** Merges overlapping or touching intervals. */
export function mergeIntervals(intervals: readonly Interval[], touch: number): [number, number][] {
  const sorted = intervals
    .map(([a, b]) => [Math.min(a, b), Math.max(a, b)] as [number, number])
    .sort((x, y) => x[0] - y[0])
  const out: [number, number][] = []
  for (const interval of sorted) {
    const last = out[out.length - 1]
    if (last && interval[0] <= last[1] + touch) last[1] = Math.max(last[1], interval[1])
    else out.push([interval[0], interval[1]])
  }
  return out
}

/**
 * Removes parameter intervals from a path's segments and re-chains what is
 * left into polylines. A closed loop with one cut becomes one open run that
 * starts after the cut and ends before it; every further cut splits a run.
 */
export function cutPath(path: WallOutline, cuts: ReadonlyMap<number, readonly Interval[]>, tolerance: number): WallOutline[] {
  const segments = segmentsOf(path)
  if (cuts.size === 0 || segments.length === 0) return [path]

  // What survives of each segment, as parameter intervals.
  const kept: [number, number][][] = segments.map((segment, index) => {
    const length = distance(segment.a, segment.b)
    const removed = mergeIntervals(cuts.get(index) ?? [], length > 0 ? tolerance / length : 0)
    const pieces: [number, number][] = []
    let cursor = 0
    for (const [t0, t1] of removed) {
      if (t0 > cursor) pieces.push([cursor, Math.min(t0, 1)])
      cursor = Math.max(cursor, t1)
    }
    if (cursor < 1) pieces.push([cursor, 1])
    return pieces.filter(([t0, t1]) => (t1 - t0) * length >= tolerance)
  })
  const untouched = (pieces: readonly Interval[]): boolean => pieces.length === 1 && pieces[0]?.[0] === 0 && pieces[0]?.[1] === 1

  const out: WallOutline[] = []
  let current: Point2D[] = []
  const flush = (): void => {
    if (current.length >= 2) out.push({ points: current, closed: false })
    current = []
  }
  const emit = (index: number, t0: number, t1: number): void => {
    const segment = segments[index] as Segment
    const a = lerp(segment.a, segment.b, t0)
    const b = lerp(segment.a, segment.b, t1)
    const tail = current[current.length - 1]
    if (tail && t0 === 0 && distance(tail, a) <= 1e-6) current.push(b)
    else {
      flush()
      current = [a, b]
    }
  }

  if (!path.closed) {
    kept.forEach((pieces, index) => pieces.forEach(([t0, t1]) => emit(index, t0, t1)))
    flush()
    return out
  }

  // Start on a cut segment so the run does not begin mid-loop. Its pieces before
  // the cut belong to the tail of the run and are emitted when the walk returns.
  const start = kept.findIndex((pieces) => !untouched(pieces))
  if (start < 0) return [path]
  for (let k = 0; k <= segments.length; k++) {
    const index = (start + k) % segments.length
    for (const [t0, t1] of kept[index] ?? []) {
      if (k === 0 && t0 === 0) continue
      if (k === segments.length && t0 !== 0) continue
      emit(index, t0, t1)
    }
  }
  flush()
  return out
}

/**
 * Where `segment` runs along an already-accepted `other`, the overlap as an
 * interval of `segment`, or null when they are not the same stretch of wall.
 */
function overlapAlong(segment: Segment, other: Segment, tolerance: number): Interval | null {
  if (lineDistance(segment.a, other) > tolerance || lineDistance(segment.b, other) > tolerance) return null
  const length = distance(other.a, other.b)
  if (length === 0) return null
  const ta = projectOnto(segment.a, other)
  const tb = projectOnto(segment.b, other)
  const lo = Math.max(Math.min(ta, tb), 0)
  const hi = Math.min(Math.max(ta, tb), 1)
  // Meeting end to end is not overlapping.
  if ((hi - lo) * length < tolerance) return null
  // Back onto the segment's own parameter.
  const s0 = clamp01(projectOnto(lerp(other.a, other.b, lo), segment))
  const s1 = clamp01(projectOnto(lerp(other.a, other.b, hi), segment))
  return s1 > s0 ? [s0, s1] : [s1, s0]
}

// ------------------------------------------------------------------- doors --

interface Circle {
  readonly centre: Point2D
  readonly radius: number
}

function circleThrough(p: Point2D, q: Point2D, r: Point2D): Circle | null {
  const d = 2 * (p.x * (q.y - r.y) + q.x * (r.y - p.y) + r.x * (p.y - q.y))
  if (Math.abs(d) < 1e-9) return null
  const p2 = p.x * p.x + p.y * p.y
  const q2 = q.x * q.x + q.y * q.y
  const r2 = r.x * r.x + r.y * r.y
  const centre = {
    x: (p2 * (q.y - r.y) + q2 * (r.y - p.y) + r2 * (p.y - q.y)) / d,
    y: (p2 * (r.x - q.x) + q2 * (p.x - r.x) + r2 * (q.x - p.x)) / d,
  }
  return { centre, radius: distance(centre, p) }
}

/** The circle a flattened arc lies on, if it lies on one and sweeps like a door. */
function doorSwingOf(path: StyledPath, longer: number): Circle | null {
  if (path.closed || path.points.length < 3) return null
  const first = path.points[0]
  const middle = path.points[Math.floor(path.points.length / 2)]
  const last = path.points[path.points.length - 1]
  if (!first || !middle || !last) return null
  if (distance(first, last) < longer * DOOR_RADIUS_MIN) return null

  const circle = circleThrough(first, middle, last)
  if (!circle) return null
  const { centre, radius } = circle
  if (radius < longer * DOOR_RADIUS_MIN || radius > longer * DOOR_RADIUS_MAX) return null
  for (const p of path.points) if (Math.abs(distance(p, centre) - radius) > radius * ARC_FIT) return null

  let sweep = 0
  for (let i = 1; i < path.points.length; i++) {
    const a = path.points[i - 1] as Point2D
    const b = path.points[i] as Point2D
    let delta = Math.atan2(b.y - centre.y, b.x - centre.x) - Math.atan2(a.y - centre.y, a.x - centre.x)
    if (delta > Math.PI) delta -= 2 * Math.PI
    if (delta < -Math.PI) delta += 2 * Math.PI
    sweep += Math.abs(delta)
  }
  return sweep >= SWEEP_MIN && sweep <= SWEEP_MAX ? circle : null
}

interface Opening {
  readonly wall: number
  readonly segment: number
  readonly interval: Interval
  readonly source: 'erasure' | 'arc'
}

/** Paper-coloured strokes over a wall: the drawing erased that stretch. */
function erasedOpenings(paths: readonly StyledPath[], walls: readonly Segment[][], envelope: Box, tolerance: number): Opening[] {
  const out: Opening[] = []
  for (const path of paths) {
    if (!path.stroked || path.curved || path.strokeLuminance < PAPER_LUMINANCE) continue
    if (!within(path, envelope)) continue
    const reach = tolerance + path.lineWidth / 2
    for (const erasure of segmentsOf(path)) {
      walls.forEach((segments, wall) => {
        segments.forEach((segment, index) => {
          if (lineDistance(erasure.a, segment) > reach || lineDistance(erasure.b, segment) > reach) return
          const length = distance(segment.a, segment.b)
          if (length === 0) return
          const ta = projectOnto(erasure.a, segment)
          const tb = projectOnto(erasure.b, segment)
          const t0 = Math.max(0, Math.min(ta, tb))
          const t1 = Math.min(1, Math.max(ta, tb))
          if ((t1 - t0) * length >= tolerance) out.push({ wall, segment: index, interval: [t0, t1], source: 'erasure' })
        })
      })
    }
  }
  return out
}

/**
 * Door swings: the hinge is the arc's centre and sits on the wall; the leaf
 * opens to the wall point one radius away. A half-turn swing (a double door)
 * has both ends on the wall and spans between them.
 */
function swungOpenings(paths: readonly StyledPath[], walls: readonly Segment[][], envelope: Box, tolerance: number): Opening[] {
  const longer = longerSide(envelope)
  const out: Opening[] = []
  for (const path of paths) {
    if (!path.curved || !path.stroked || path.strokeLuminance >= PAPER_LUMINANCE) continue
    if (!within(path, inflate(envelope, tolerance))) continue
    const swing = doorSwingOf(path, longer)
    if (!swing) continue

    // The longest wall the hinge sits on. A leaf drawn out from the hinge also
    // passes through it, but is only ever one radius long.
    let host: { wall: number; segment: number; length: number } | null = null
    for (let wall = 0; wall < walls.length; wall++) {
      const segments = walls[wall] ?? []
      for (let index = 0; index < segments.length; index++) {
        const segment = segments[index] as Segment
        const length = distance(segment.a, segment.b)
        if (segmentDistance(swing.centre, segment) > tolerance) continue
        if (!host || length > host.length) host = { wall, segment: index, length }
      }
    }
    if (!host) continue
    const segment = walls[host.wall]?.[host.segment] as Segment
    const first = path.points[0] as Point2D
    const last = path.points[path.points.length - 1] as Point2D
    const onWall = [first, last].filter((p) => lineDistance(p, segment) <= tolerance).map((p) => projectOnto(p, segment))
    if (onWall.length === 0) continue
    const ts = [projectOnto(swing.centre, segment), ...onWall]
    const t0 = Math.max(0, Math.min(...ts))
    const t1 = Math.min(1, Math.max(...ts))
    if ((t1 - t0) * host.length >= tolerance) out.push({ wall: host.wall, segment: host.segment, interval: [t0, t1], source: 'arc' })
  }
  return out
}

// ------------------------------------------------------------------- scale --

function parseDimension(text: string): number | null {
  const match = /(\d+(?:[.,]\d+)?)\s*(mm|cm|m)(?![a-z])/i.exec(text)
  if (!match) return null
  const value = Number.parseFloat((match[1] as string).replace(',', '.'))
  const unit = UNITS[(match[2] as string).toLowerCase()]
  return Number.isFinite(value) && value > 0 && unit ? value * unit : null
}

/**
 * Finds the drawing's dimension lines and reads the scale off them.
 *
 * A dimension line is a single straight stroke, lighter than the walls, with
 * a label naming its length at its middle. Every such pairing gives a
 * metres-per-unit estimate; room labels that name an area pair with whatever
 * is nearest and disagree with each other, so only the agreeing majority
 * counts. A line in that majority is a dimension when it also has what walls
 * never have: terminators — ticks or arrowheads (short strokes at its ends)
 * or extension lines (perpendicular strokes from its ends to what it
 * measures). It is marked with them. A labelled line without any is left to
 * attachment, since a thin partition annotated with its length looks the
 * same from here. Returns the scale, or null when the drawing carries no
 * agreeing dimensions, in which case nothing is marked.
 */
function markDimensions(
  paths: readonly StyledPath[],
  labels: readonly TextLabel[],
  factOf: (path: StyledPath) => Fact,
  isSeed: (path: StyledPath) => boolean,
): number | null {
  const light = (path: StyledPath): boolean => factOf(path).reason === null && !isSeed(path) && !path.curved
  const lines = paths.filter((path) => light(path) && path.points.length === 2)
  const pairs: { line: StyledPath; estimate: number; height: number }[] = []
  for (const label of labels) {
    const metres = parseDimension(label.text)
    if (metres === null) continue
    const centre = { x: label.x, y: label.y }
    let best: StyledPath | null = null
    let nearest = label.height * (LABEL_REACH + 1)
    for (const line of lines) {
      const a = line.points[0] as Point2D
      const b = line.points[1] as Point2D
      if (distance(a, b) < label.height * 3) continue
      const d = distance(centre, lerp(a, b, 0.5))
      if (d < nearest) {
        nearest = d
        best = line
      }
    }
    if (best) pairs.push({ line: best, estimate: metres / distance(best.points[0] as Point2D, best.points[1] as Point2D), height: label.height })
  }
  if (pairs.length < 2) return null

  const sorted = pairs.map((pair) => pair.estimate).sort((a, b) => a - b)
  const median = sorted[Math.floor(sorted.length / 2)] as number
  const agreeing = pairs.filter((pair) => Math.abs(pair.estimate - median) <= median * SCALE_AGREEMENT)
  if (agreeing.length < 2 || agreeing.length * 2 < pairs.length) return null

  for (const { line, height } of agreeing) {
    const a = line.points[0] as Point2D
    const b = line.points[1] as Point2D
    const direction = directionOf({ a, b })
    const terminators: StyledPath[] = []
    for (const other of paths) {
      if (other === line || !light(other)) continue
      const first = other.points[0]
      const last = other.points[other.points.length - 1]
      if (!first || !last) continue
      const atEnd = [first, last].some((end) => distance(end, a) <= height || distance(end, b) <= height)
      if (!atEnd) continue
      const tick = pathLength(other) <= height * DIMENSION_TICK
      const otherDirection = other.points.length === 2 ? directionOf({ a: first, b: last }) : null
      const extension =
        direction !== null && otherDirection !== null && Math.abs(direction.x * otherDirection.x + direction.y * otherDirection.y) <= PERPENDICULAR
      if (tick || extension) terminators.push(other)
    }
    if (terminators.length === 0) continue
    factOf(line).reason = 'dimension'
    for (const terminator of terminators) factOf(terminator).reason = 'dimension'
  }
  const estimates = agreeing.map((pair) => pair.estimate).sort((a, b) => a - b)
  return estimates[Math.floor(estimates.length / 2)] as number
}

// -------------------------------------------------------------------- main --

export function detectWalls(
  paths: readonly StyledPath[],
  labels: readonly TextLabel[],
  options: DetectOptions = {},
): DetectedWalls {
  const { walls, envelope, metersPerUnit, openings } = detectWallsDetailed(paths, labels, options)
  return { walls, envelope, metersPerUnit, openings }
}

/** What is learnt about one input path as the pipeline runs. */
interface Fact {
  reason: RejectReason | null
  seed: boolean
  attached: boolean
  kept: boolean
}

function widthClassOf(path: StyledPath, wallWidth: number): WallCandidate['widthClass'] {
  if (isBody(path) || wallWidth === 0 || path.lineWidth >= wallWidth * SEED_WIDTH_RATIO) return 'heavy'
  return path.lineWidth >= wallWidth * 0.4 ? 'medium' : 'thin'
}

/** The nearest label within reach of the path, by its centre's distance to the line. */
function nearestLabel(path: StyledPath, labels: readonly TextLabel[]): string | undefined {
  const segments = segmentsOf(path)
  const first = path.points[0]
  let best: string | undefined
  let nearest = Infinity
  for (const label of labels) {
    const centre = { x: label.x, y: label.y }
    const d = segments.length > 0 ? polylineDistance(centre, segments) : first ? distance(centre, first) : Infinity
    if (d <= label.height * LABEL_REACH && d < nearest) {
      nearest = d
      best = label.text
    }
  }
  return best
}

function candidateOf(
  id: number,
  path: StyledPath,
  fact: Fact,
  wallWidth: number,
  room: Box | null,
  labels: readonly TextLabel[],
): WallCandidate {
  const text = nearestLabel(path, labels)
  return {
    id,
    points: path.points,
    closed: path.closed,
    curved: path.curved,
    lengthUnits: pathLength(path),
    bbox: bboxOf([path]) ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 },
    widthClass: widthClassOf(path, wallWidth),
    attached: fact.attached,
    insideEnvelope: room !== null && within(path, room),
    kept: fact.kept,
    ...(fact.kept ? {} : { rejectReason: fact.reason ?? 'floating' }),
    ...(text !== undefined ? { nearestText: text } : {}),
  }
}

/**
 * `detectWalls`, keeping its working: every input path comes back as a
 * candidate with the detector's verdict and reason, and every output wall
 * names the candidate it was cut from.
 */
export function detectWallsDetailed(
  paths: readonly StyledPath[],
  labels: readonly TextLabel[],
  options: DetectOptions = {},
): DetailedDetection {
  const includeCurves = options.includeCurves === true
  const facts = new Map<StyledPath, Fact>()
  for (const path of paths) {
    facts.set(path, { reason: rejectionOf(path, includeCurves), seed: false, attached: false, kept: false })
  }
  const factOf = (path: StyledPath): Fact => facts.get(path) as Fact

  // Not in the print: a path whose centre lies off the page. A generator that
  // parks a legend outside the sheet still paints it, and pdf.js still reports it.
  if (options.page) {
    const page = options.page
    for (const path of paths) {
      const fact = factOf(path)
      const box = bboxOf([path])
      if (fact.reason !== null || !box) continue
      const cx = (box.minX + box.maxX) / 2
      const cy = (box.minY + box.maxY) / 2
      if (cx < page.minX || cx > page.maxX || cy < page.minY || cy > page.maxY) fact.reason = 'off-page'
    }
  }

  const finish = (
    walls: readonly WallOutline[],
    wallSources: readonly (readonly number[])[],
    envelope: Box | null,
    metersPerUnit: number | null,
    openings: number,
    room: Box | null,
    wallWidth: number,
  ): DetailedDetection => ({
    walls,
    envelope,
    metersPerUnit,
    openings,
    labels,
    wallSources,
    candidates: paths.map((path, id) => candidateOf(id, path, factOf(path), wallWidth, room, labels)),
  })

  // ---- 1. weight ------------------------------------------------------------
  const inked = paths.filter((path) => factOf(path).reason === null)
  const wallWidth = wallWidthOf(inked.filter((path) => path.stroked))
  const isSeed = (path: StyledPath): boolean => isBody(path) || path.lineWidth >= wallWidth * SEED_WIDTH_RATIO
  // Measurements are not walls, and their extension lines touch the walls
  // they measure, so they go before anything is allowed to attach.
  const metersPerUnit = markDimensions(paths, labels, factOf, isSeed)
  const ink = inked.filter((path) => factOf(path).reason === null)
  if (ink.length === 0) return finish([], [], null, metersPerUnit, 0, null, wallWidth)
  for (const path of ink) factOf(path).seed = isSeed(path)
  const sheet = bboxOf(ink.filter(isSeed))
  if (!sheet) return finish([], [], null, metersPerUnit, 0, null, wallWidth)

  // ---- 2. attachment ----------------------------------------------------------
  // Tolerances are provisional here — sized from every seed on the sheet,
  // legend samples included — and re-derived from the building once found.
  const roughTolerance = Math.max(wallWidth * 2, longerSide(sheet) * TOLERANCE_RATIO)
  const roughDoorway = longerSide(sheet) * DOORWAY_RATIO
  const boxes = ink.map((path) => inflate(bboxOf([path]) as Box, Math.max(roughTolerance, roughDoorway) / 2))
  const components = new Components(ink.length)
  for (let i = 0; i < ink.length; i++) {
    for (let j = i + 1; j < ink.length; j++) {
      if (!overlaps(boxes[i] as Box, boxes[j] as Box)) continue
      if (touches(ink[i] as StyledPath, ink[j] as StyledPath, roughTolerance, roughDoorway)) components.union(i, j)
    }
  }
  // The network carrying the most seed length is the building.
  const seedLength = new Map<number, number>()
  ink.forEach((path, index) => {
    if (!isSeed(path)) return
    const root = components.find(index)
    seedLength.set(root, (seedLength.get(root) ?? 0) + pathLength(path))
  })
  let building = -1
  let most = 0
  for (const [root, length] of seedLength) {
    if (length > most) {
      most = length
      building = root
    }
  }
  if (building < 0) return finish([], [], null, metersPerUnit, 0, null, wallWidth)
  const network: StyledPath[] = []
  ink.forEach((path, index) => {
    if (components.find(index) === building) network.push(path)
    else factOf(path).reason = 'floating'
  })

  // A stub — a straight seed with an end that touches nothing — cannot set
  // the building's extent. It is a leader to a note, or a door leaf; a wall
  // that defined the outline would meet another at that end.
  const free = (end: Point2D, self: StyledPath): boolean =>
    !network.some((other) => other !== self && polylineDistance(end, segmentsOf(other)) <= roughTolerance)
  const stub = (path: StyledPath): boolean =>
    !path.closed && path.points.length === 2 && path.points.some((end) => free(end, path))
  const framing = network.filter((path) => isSeed(path) && !stub(path))
  let envelope = bboxOf(framing.length > 0 ? framing : network.filter(isSeed)) as Box
  // A network seeded by one line has no area; take the whole of it instead.
  if (Math.min(envelope.maxX - envelope.minX, envelope.maxY - envelope.minY) < 0.05 * longerSide(envelope)) {
    envelope = bboxOf(network) as Box
  }
  const longer = longerSide(envelope)
  if (longer <= 0) return finish([], [], null, metersPerUnit, 0, null, wallWidth)
  const tolerance = Math.max(wallWidth * 2, longer * TOLERANCE_RATIO)
  const room = inflate(envelope, tolerance)
  const attached: StyledPath[] = []
  for (const path of network) {
    const fact = factOf(path)
    fact.attached = true
    if (within(path, room)) attached.push(path)
    else fact.reason = 'outside-envelope'
  }
  if (attached.length === 0) return finish([], [], null, metersPerUnit, 0, room, wallWidth)

  // Heavy walls first, then the longest thin ones: each is snapped onto what
  // is already accepted and loses any stretch that repeats it.
  const ordered = attached
    .map((path) => ({ path, seed: isSeed(path), length: pathLength(path) }))
    .sort((a, b) => Number(b.seed) - Number(a.seed) || b.length - a.length)
  const snapReach = tolerance + wallWidth / 2
  const accepted: Segment[] = []
  const walls: WallOutline[] = []
  const sourceOf: StyledPath[] = []
  for (const { path } of ordered) {
    const points = path.points.map((p) => {
      let best: Segment | null = null
      let nearest = snapReach
      for (const segment of accepted) {
        const d = segmentDistance(p, segment)
        if (d < nearest) {
          nearest = d
          best = segment
        }
      }
      return best ? lerp(best.a, best.b, clamp01(projectOnto(p, best))) : p
    })
    const snapped: WallOutline = { points, closed: path.closed }
    const duplicates = new Map<number, Interval[]>()
    segmentsOf(snapped).forEach((segment, index) => {
      for (const other of accepted) {
        const overlap = overlapAlong(segment, other, tolerance)
        if (overlap) duplicates.set(index, [...(duplicates.get(index) ?? []), overlap])
      }
    })
    const pieces = cutPath(snapped, duplicates, tolerance)
    const fact = factOf(path)
    if (pieces.length === 0) fact.reason = 'duplicate'
    else fact.kept = true
    for (const piece of pieces) {
      walls.push(piece)
      sourceOf.push(path)
      accepted.push(...segmentsOf(piece))
    }
  }

  // ---- 3. doors ---------------------------------------------------------------
  const wallSegments = walls.map(segmentsOf)
  const found = [
    ...erasedOpenings(paths, wallSegments, room, tolerance),
    ...swungOpenings(paths, wallSegments, room, tolerance),
  ]
  const perSegment = new Map<string, Opening[]>()
  for (const opening of found) {
    const key = `${opening.wall}:${opening.segment}`
    perSegment.set(key, [...(perSegment.get(key) ?? []), opening])
  }
  const cuts = walls.map(() => new Map<number, Interval[]>())
  const doorBoxes: { wall: number; a: Point2D; b: Point2D }[] = []
  for (const list of perSegment.values()) {
    const { wall, segment: index } = list[0] as Opening
    const segment = wallSegments[wall]?.[index] as Segment
    const length = distance(segment.a, segment.b)
    // Where the drawing erased the wall, that is the opening; a swing on the
    // same stretch only repeats it, less precisely.
    const erased = list.some((opening) => opening.source === 'erasure')
    const intervals = mergeIntervals(
      list.filter((opening) => !erased || opening.source === 'erasure').map((opening) => opening.interval),
      length > 0 ? tolerance / length : 0,
    )
    cuts[wall]?.set(index, intervals)
    for (const [t0, t1] of intervals) doorBoxes.push({ wall, a: lerp(segment.a, segment.b, t0), b: lerp(segment.a, segment.b, t1) })
  }

  // The leaf and threshold lines drawn inside an opening go with the door.
  const isDoorDrawing = (path: WallOutline, wall: number): boolean =>
    doorBoxes.some((box) => {
      if (box.wall === wall) return false
      const span = distance(box.a, box.b)
      if (span === 0) return false
      const u = { x: (box.b.x - box.a.x) / span, y: (box.b.y - box.a.y) / span }
      return path.points.every((p) => {
        const dx = p.x - box.a.x
        const dy = p.y - box.a.y
        const along = dx * u.x + dy * u.y
        const across = Math.abs(dy * u.x - dx * u.y)
        return along >= -tolerance && along <= span + tolerance && across <= span + tolerance
      })
    })

  const result: WallOutline[] = []
  const wallSources: number[][] = []
  const survivors = new Map<StyledPath, number>()
  const leaves = new Set<StyledPath>()
  walls.forEach((wall, index) => {
    const source = sourceOf[index] as StyledPath
    if (isDoorDrawing(wall, index)) {
      leaves.add(source)
      return
    }
    for (const piece of cutPath(wall, cuts[index] ?? new Map(), tolerance)) {
      result.push(piece)
      wallSources.push([paths.indexOf(source)])
      survivors.set(source, (survivors.get(source) ?? 0) + 1)
    }
  })
  // A path with no piece left is not a wall after all: a door leaf, or a
  // stretch the drawing erased entirely.
  for (const path of attached) {
    const fact = factOf(path)
    if (!fact.kept || (survivors.get(path) ?? 0) > 0) continue
    fact.kept = false
    fact.reason = leaves.has(path) ? 'door-leaf' : 'paper'
  }

  return finish(result, wallSources, bboxOf(result) ?? envelope, metersPerUnit, doorBoxes.length, room, wallWidth)
}
