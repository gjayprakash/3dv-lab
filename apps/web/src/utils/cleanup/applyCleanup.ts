import type { CleanupCandidateIn, CleanupResult, OpeningKind, OpeningSpec } from '@venue/shared'
import { OPENING_WIDTH_METRES } from '@venue/shared'
import type { Point2D } from '../../types'
import {
  FINAL_REJECTIONS,
  cutPath,
  distance,
  lineDistance,
  pathLength,
  projectOnto,
  segmentsOf,
  type DetailedDetection,
  type Interval,
  type Segment,
  type WallCandidate,
  type WallOutline,
} from '../wallDetection'

/**
 * Turns the model's labels into geometry, in code, in page units.
 *
 * Three passes, each bounded so the drawing stays the drawing:
 *
 * - `applyVerdicts` drops the candidates the model rejected and admits the
 *   ones it kept that the detector had dropped. Walls the detector kept keep
 *   the detector's geometry — snapped, de-duplicated, doors already cut.
 * - `cutOpenings` finds each named opening on the wall it belongs to and
 *   removes the interval, widening an existing gap when it is narrower and
 *   leaving it alone when it is wider.
 * - `standardize` straightens what is left within small tolerances: angles a
 *   few degrees off square, gaps a few centimetres wide, collinear pieces
 *   that should be one — and never moves any vertex more than `MAX_MOVE_M`.
 *
 * Everything here is pure; the caller scales the result into metres with the
 * same step the raw parse used, so before and after line up.
 */

/** An opening as cut: where it is, which way its wall runs, how wide. */
export interface Opening {
  readonly kind: OpeningKind
  readonly label?: string
  /** Centre of the opening, page units. */
  readonly position: Point2D
  /** Unit direction of the wall through it. */
  readonly direction: Point2D
  readonly widthUnits: number
}

export interface CleanedWalls {
  readonly walls: readonly WallOutline[]
  /** Candidate ids each wall was built from, aligned with `walls`. */
  readonly sources: readonly (readonly number[])[]
  readonly openings: readonly Opening[]
}

export interface StandardizeOptions {
  readonly angleSnapDeg: number
  readonly gapCloseM: number
  readonly collinearMergeM: number
  readonly minSegmentM: number
}

export const STANDARDIZE_DEFAULTS: StandardizeOptions = {
  angleSnapDeg: 3,
  gapCloseM: 0.2,
  collinearMergeM: 0.3,
  minSegmentM: 0.15,
}

/** No vertex ever ends up farther than this from where the drawing put it. */
export const MAX_MOVE_M = 0.1

/** Most candidates one request carries; the API refuses more. */
export const MAX_CANDIDATES = 400

const clamp = (value: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, value))
const unit = (s: Segment): Point2D => {
  const length = distance(s.a, s.b)
  return length > 0 ? { x: (s.b.x - s.a.x) / length, y: (s.b.y - s.a.y) / length } : { x: 1, y: 0 }
}

/** The point a fraction of the way along a polyline's length, and the direction there. */
function along(path: WallOutline, fraction: number): { readonly point: Point2D; readonly direction: Point2D } | null {
  const segments = segmentsOf(path)
  const total = pathLength(path)
  if (segments.length === 0 || total === 0) return null
  let remaining = clamp(fraction, 0, 1) * total
  for (const segment of segments) {
    const length = distance(segment.a, segment.b)
    if (remaining <= length || segment === segments[segments.length - 1]) {
      const t = length > 0 ? clamp(remaining / length, 0, 1) : 0
      return {
        point: { x: segment.a.x + (segment.b.x - segment.a.x) * t, y: segment.a.y + (segment.b.y - segment.a.y) * t },
        direction: unit(segment),
      }
    }
    remaining -= length
  }
  return null
}

// ---------------------------------------------------------------- request --

/**
 * The candidates as the model should see them: the detector's facts in
 * metres, curved paths last and the list capped, because a busy plan's
 * hundred chair circles are the least useful thing to spend the budget on.
 */
export function toCleanupCandidates(
  detection: DetailedDetection,
  metresPerUnit: number,
  limit = MAX_CANDIDATES,
): CleanupCandidateIn[] {
  // What no verdict could change is not asked about: it would only cost tokens.
  const ranked = detection.candidates
    .filter((candidate) => !candidate.rejectReason || !FINAL_REJECTIONS.has(candidate.rejectReason))
    .sort((a, b) => Number(a.curved) - Number(b.curved) || Number(b.kept) - Number(a.kept) || b.lengthUnits - a.lengthUnits)
  return ranked.slice(0, limit).map((candidate) => ({
    id: candidate.id,
    widthClass: candidate.widthClass,
    attached: candidate.attached,
    insideEnvelope: candidate.insideEnvelope,
    kept: candidate.kept,
    curved: candidate.curved,
    closed: candidate.closed,
    lengthMetres: round(candidate.lengthUnits * metresPerUnit),
    bboxMetres: {
      w: round((candidate.bbox.maxX - candidate.bbox.minX) * metresPerUnit),
      h: round((candidate.bbox.maxY - candidate.bbox.minY) * metresPerUnit),
    },
    ...(candidate.nearestText !== undefined ? { nearestText: candidate.nearestText } : {}),
  }))
}

const round = (value: number): number => Math.round(value * 100) / 100

// --------------------------------------------------------------- verdicts --

/**
 * The walls after the model's verdicts.
 *
 * A candidate the model named takes the model's word; one it did not keeps
 * the detector's. A kept wall keeps the detector's geometry for it; a
 * candidate the detector rejected and the model kept comes in as drawn —
 * unless the rejection was final: a path off the page, in the paper colour or
 * measuring the drawing is not part of the plan, whatever a model says of it.
 */
export function applyVerdicts(detection: DetailedDetection, result: CleanupResult): CleanedWalls {
  const keepById = new Map(result.verdicts.map((verdict) => [verdict.id, verdict.keep]))
  const keep = (candidate: WallCandidate): boolean => {
    if (candidate.rejectReason && FINAL_REJECTIONS.has(candidate.rejectReason)) return false
    return keepById.get(candidate.id) ?? candidate.kept
  }

  const walls: WallOutline[] = []
  const sources: (readonly number[])[] = []
  detection.walls.forEach((wall, index) => {
    const ids = detection.wallSources[index] ?? []
    const candidate = detection.candidates[ids[0] ?? -1]
    if (candidate && keep(candidate)) {
      walls.push(wall)
      sources.push(ids)
    }
  })
  for (const candidate of detection.candidates) {
    if (candidate.kept || !keep(candidate) || candidate.points.length < 2) continue
    walls.push({ points: candidate.points, closed: candidate.closed })
    sources.push([candidate.id])
  }
  return { walls, sources, openings: [] }
}

// --------------------------------------------------------------- openings --

/**
 * Cuts the model's openings out of the walls.
 *
 * An opening names a candidate and a fraction along it as drawn — the number
 * the model read off the overlay — so the centre is found on the candidate's
 * own polyline, then cut from every wall piece built from that candidate that
 * passes through it. A gap the detector already cut there is widened when it
 * is narrower than the opening and left alone when it is wider; either way the
 * opening is recorded, because a doorway is a doorway whoever found it.
 */
export function cutOpenings(
  cleaned: CleanedWalls,
  openings: readonly OpeningSpec[],
  candidates: readonly WallCandidate[],
  metresPerUnit: number,
): CleanedWalls {
  const cuts = cleaned.walls.map(() => new Map<number, Interval[]>())
  const recorded: Opening[] = [...cleaned.openings]
  // A piece shorter than this after a cut is a sliver, not a wall.
  const minPiece = 0.05 / metresPerUnit

  for (const spec of openings) {
    const candidate = candidates[spec.candidateId]
    if (!candidate) continue
    const found = along({ points: candidate.points, closed: candidate.closed }, spec.alongFraction)
    if (!found) continue
    const widthUnits = clamp(spec.widthMetres, OPENING_WIDTH_METRES.min, OPENING_WIDTH_METRES.max) / metresPerUnit
    const half = widthUnits / 2
    let direction = found.direction

    cleaned.walls.forEach((wall, wallIndex) => {
      if (!(cleaned.sources[wallIndex] ?? []).includes(spec.candidateId)) return
      segmentsOf(wall).forEach((segment, segmentIndex) => {
        const length = distance(segment.a, segment.b)
        if (length === 0 || lineDistance(found.point, segment) > half) return
        const t = projectOnto(found.point, segment)
        const t0 = Math.max(0, t - half / length)
        const t1 = Math.min(1, t + half / length)
        if (t1 <= t0) return
        const list = cuts[wallIndex] as Map<number, Interval[]>
        list.set(segmentIndex, [...(list.get(segmentIndex) ?? []), [t0, t1]])
        direction = unit(segment)
      })
    })

    recorded.push({
      kind: spec.kind,
      ...(spec.label ? { label: spec.label } : {}),
      position: found.point,
      direction,
      widthUnits,
    })
  }

  const walls: WallOutline[] = []
  const sources: (readonly number[])[] = []
  cleaned.walls.forEach((wall, index) => {
    for (const piece of cutPath(wall, cuts[index] ?? new Map(), minPiece)) {
      walls.push(piece)
      sources.push(cleaned.sources[index] ?? [])
    }
  })
  return { walls, sources, openings: recorded }
}

// ------------------------------------------------------------ standardize --

interface Piece {
  a: Point2D
  b: Point2D
  readonly sources: readonly number[]
}

/** Whether a point lies within an opening's span, along its wall. */
function insideOpening(point: Point2D, openings: readonly Opening[], slack: number): boolean {
  return openings.some((opening) => {
    const dx = point.x - opening.position.x
    const dy = point.y - opening.position.y
    const alongWall = Math.abs(dx * opening.direction.x + dy * opening.direction.y)
    const acrossWall = Math.abs(dx * -opening.direction.y + dy * opening.direction.x)
    return alongWall <= opening.widthUnits / 2 + slack && acrossWall <= slack
  })
}

/**
 * Straightens walls within small tolerances. Page units in, page units out;
 * the tolerances are given in metres and converted with `metresPerUnit`.
 *
 * Every move is budgeted against the vertex's drawn position: a segment is
 * snapped square only when rotating it about its midpoint moves its ends
 * less than half the budget, and two ends are joined only when their meeting
 * point is within the budget of both. Merging collinear pieces removes
 * vertices and moves none. So `MAX_MOVE_M` holds by construction, and the
 * caller can assert it.
 */
export function standardize(
  cleaned: CleanedWalls,
  metresPerUnit: number,
  options: StandardizeOptions = STANDARDIZE_DEFAULTS,
): CleanedWalls {
  const toUnits = (metres: number): number => metres / metresPerUnit
  const maxMove = toUnits(MAX_MOVE_M)
  const snapRad = (options.angleSnapDeg * Math.PI) / 180
  const gapClose = toUnits(options.gapCloseM)
  const collinearMerge = toUnits(options.collinearMergeM)
  const minSegment = toUnits(options.minSegmentM)
  const openingSlack = toUnits(0.05)

  // 1. Explode into pieces that remember where their ends were drawn.
  const pieces: Piece[] = []
  const drawn = new Map<Piece, { a: Point2D; b: Point2D }>()
  cleaned.walls.forEach((wall, index) => {
    for (const segment of segmentsOf(wall)) {
      const piece: Piece = { a: segment.a, b: segment.b, sources: cleaned.sources[index] ?? [] }
      pieces.push(piece)
      drawn.set(piece, { a: segment.a, b: segment.b })
    }
  })

  // 2. Snap angles to the nearest quarter turn, rotating about the midpoint.
  for (const piece of pieces) {
    const length = distance(piece.a, piece.b)
    if (length === 0) continue
    const angle = Math.atan2(piece.b.y - piece.a.y, piece.b.x - piece.a.x)
    const target = Math.round(angle / (Math.PI / 2)) * (Math.PI / 2)
    const delta = target - angle
    if (Math.abs(delta) > snapRad) continue
    // Each end travels along a chord of the half-length circle.
    const move = length * Math.abs(Math.sin(delta / 2))
    if (move > maxMove / 2) continue
    const mid = { x: (piece.a.x + piece.b.x) / 2, y: (piece.a.y + piece.b.y) / 2 }
    const half = { x: (Math.cos(target) * length) / 2, y: (Math.sin(target) * length) / 2 }
    piece.a = { x: mid.x - half.x, y: mid.y - half.y }
    piece.b = { x: mid.x + half.x, y: mid.y + half.y }
  }

  // 3. Close small gaps: ends of different pieces meeting within reach are
  //    moved to a common point, unless that point is a doorway.
  type End = { piece: Piece; which: 'a' | 'b' }
  const ends: End[] = pieces.flatMap((piece) => [{ piece, which: 'a' as const }, { piece, which: 'b' as const }])
  const at = (end: End): Point2D => end.piece[end.which]
  const drawnAt = (end: End): Point2D => (drawn.get(end.piece) as { a: Point2D; b: Point2D })[end.which]
  for (let i = 0; i < ends.length; i++) {
    for (let j = i + 1; j < ends.length; j++) {
      const p = ends[i] as End
      const q = ends[j] as End
      if (p.piece === q.piece) continue
      const gap = distance(at(p), at(q))
      if (gap === 0 || gap > gapClose) continue
      // Two squared walls meet where their lines cross, which keeps both
      // square; the midpoint would tilt each by half the gap. Parallel ends
      // have no crossing and take the midpoint.
      const midpoint = { x: (at(p).x + at(q).x) / 2, y: (at(p).y + at(q).y) / 2 }
      const crossing = linesCross(p.piece, q.piece)
      const meeting =
        crossing && distance(crossing, drawnAt(p)) <= maxMove && distance(crossing, drawnAt(q)) <= maxMove
          ? crossing
          : midpoint
      if (distance(meeting, drawnAt(p)) > maxMove || distance(meeting, drawnAt(q)) > maxMove) continue
      if (insideOpening(meeting, cleaned.openings, openingSlack)) continue
      p.piece[p.which] = meeting
      q.piece[q.which] = meeting
    }
  }

  // 4. Merge collinear pieces that meet, or nearly meet, end to end — never
  //    across an opening, whose two sides are two walls on purpose.
  let merged = true
  while (merged) {
    merged = false
    outer: for (let i = 0; i < pieces.length; i++) {
      for (let j = i + 1; j < pieces.length; j++) {
        const p = pieces[i] as Piece
        const q = pieces[j] as Piece
        const joined = tryMerge(p, q, collinearMerge, maxMove, cleaned.openings, openingSlack)
        if (!joined) continue
        pieces.splice(j, 1)
        pieces.splice(i, 1, joined)
        drawn.set(joined, { a: joined.a, b: joined.b })
        merged = true
        break outer
      }
    }
  }

  // 5. Drop slivers, then chain what touches into polylines.
  const kept = pieces.filter((piece) => distance(piece.a, piece.b) >= minSegment)
  return { ...chain(kept), openings: cleaned.openings }
}

/** Where the lines through two pieces cross, or null when they are (nearly) parallel. */
function linesCross(p: Piece, q: Piece): Point2D | null {
  const up = unit(p)
  const uq = unit(q)
  const cross = up.x * uq.y - up.y * uq.x
  if (Math.abs(cross) < 0.1) return null
  const dx = q.a.x - p.a.x
  const dy = q.a.y - p.a.y
  const s = (dx * uq.y - dy * uq.x) / cross
  return { x: p.a.x + up.x * s, y: p.a.y + up.y * s }
}

/** One piece spanning two collinear ones whose near ends are within `reach`, or null. */
function tryMerge(
  p: Piece,
  q: Piece,
  reach: number,
  maxMove: number,
  openings: readonly Opening[],
  slack: number,
): Piece | null {
  const up = unit(p)
  const uq = unit(q)
  if (Math.abs(up.x * uq.y - up.y * uq.x) > 0.02) return null
  const pairs: [Point2D, Point2D, Point2D, Point2D][] = [
    [p.a, q.b, p.b, q.a],
    [p.b, q.a, p.a, q.b],
    [p.a, q.a, p.b, q.b],
    [p.b, q.b, p.a, q.a],
  ]
  for (const [nearP, nearQ, farP, farQ] of pairs) {
    const gap = distance(nearP, nearQ)
    if (gap > reach) continue
    // On the same line, not merely parallel.
    if (lineDistance(nearQ, { a: p.a, b: p.b }) > maxMove) continue
    const meeting = { x: (nearP.x + nearQ.x) / 2, y: (nearP.y + nearQ.y) / 2 }
    if (insideOpening(meeting, openings, slack)) return null
    // The far ends must really be the far ends: the pieces do not overlap.
    if (distance(farP, farQ) < Math.max(distance(p.a, p.b), distance(q.a, q.b))) continue
    return { a: farP, b: farQ, sources: [...new Set([...p.sources, ...q.sources])].sort((x, y) => x - y) }
  }
  return null
}

/** Chains pieces that share an endpoint into polylines; a chain that returns to its start is closed. */
function chain(pieces: readonly Piece[]): Pick<CleanedWalls, 'walls' | 'sources'> {
  const key = (p: Point2D): string => `${p.x.toFixed(4)},${p.y.toFixed(4)}`
  const byEnd = new Map<string, Piece[]>()
  for (const piece of pieces) {
    for (const end of [piece.a, piece.b]) byEnd.set(key(end), [...(byEnd.get(key(end)) ?? []), piece])
  }
  const used = new Set<Piece>()
  const walls: WallOutline[] = []
  const sources: (readonly number[])[] = []

  const walk = (start: Piece, from: Point2D): void => {
    const points: Point2D[] = [from]
    const ids = new Set<number>()
    let current: Piece | undefined = start
    let cursor = from
    while (current && !used.has(current)) {
      used.add(current)
      for (const id of current.sources) ids.add(id)
      cursor = key(current.a) === key(cursor) ? current.b : current.a
      points.push(cursor)
      const next = (byEnd.get(key(cursor)) ?? []).filter((piece) => !used.has(piece))
      // Only a clean continuation is followed; a junction ends the run.
      current = next.length === 1 ? next[0] : undefined
    }
    const closed = points.length > 3 && key(points[0] as Point2D) === key(points[points.length - 1] as Point2D)
    walls.push({ points: closed ? points.slice(0, -1) : points, closed })
    sources.push([...ids].sort((x, y) => x - y))
  }

  // Open runs first, from their loose ends, so a chain never starts mid-run.
  for (const piece of pieces) {
    if (used.has(piece)) continue
    const looseA = (byEnd.get(key(piece.a)) ?? []).length === 1
    const looseB = (byEnd.get(key(piece.b)) ?? []).length === 1
    if (looseA) walk(piece, piece.a)
    else if (looseB) walk(piece, piece.b)
  }
  for (const piece of pieces) if (!used.has(piece)) walk(piece, piece.a)
  return { walls, sources }
}

// -------------------------------------------------------------------- diff --

export interface PlanDiff {
  readonly removed: readonly WallOutline[]
  readonly added: readonly WallOutline[]
  readonly openings: readonly Opening[]
}

/** What changed, for the preview: walls only in the before, walls only in the after, the openings. */
export function diffPlans(before: readonly WallOutline[], after: CleanedWalls): PlanDiff {
  const signature = (wall: WallOutline): string =>
    `${wall.closed ? 'c' : 'o'}:${wall.points.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(';')}`
  const beforeKeys = new Set(before.map(signature))
  const afterKeys = new Set(after.walls.map(signature))
  return {
    removed: before.filter((wall) => !afterKeys.has(signature(wall))),
    added: after.walls.filter((wall) => !beforeKeys.has(signature(wall))),
    openings: after.openings,
  }
}
