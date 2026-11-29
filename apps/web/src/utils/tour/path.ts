import type { Point2D } from '../../types'

/**
 * Smoothing a route, and keeping it off things.
 *
 * Its own Catmull-Rom rather than three's, because the director has to stay
 * free of three: the spec it produces is data, and data should not need a
 * renderer to exist. The formula is four lines; the import would cost the whole
 * separation.
 */

/** Something the camera must not walk into: a footprint, as a circle. */
export interface Obstacle {
  readonly at: Point2D
  readonly radius: number
}

/**
 * Centripetal Catmull-Rom through the points, sampled at roughly `step` metres.
 *
 * Centripetal rather than uniform: with points spaced as unevenly as doorways
 * and room centres are, a uniform parameterisation loops the curve back on
 * itself around the tight ones, which would walk the camera through a wall on
 * the way past a door.
 */
export function smoothPath(points: readonly Point2D[], step = 0.25): Point2D[] {
  if (points.length < 2) return [...points]
  const padded = [points[0] as Point2D, ...points, points[points.length - 1] as Point2D]
  const out: Point2D[] = []

  for (let i = 0; i < padded.length - 3; i += 1) {
    const p0 = padded[i] as Point2D
    const p1 = padded[i + 1] as Point2D
    const p2 = padded[i + 2] as Point2D
    const p3 = padded[i + 3] as Point2D

    // Knot spacing by the square root of distance is what "centripetal" means.
    const knot = (a: Point2D, b: Point2D): number => Math.sqrt(Math.hypot(b.x - a.x, b.y - a.y)) || 1e-4
    const t0 = 0
    const t1 = t0 + knot(p0, p1)
    const t2 = t1 + knot(p1, p2)
    const t3 = t2 + knot(p2, p3)

    const samples = Math.max(2, Math.ceil(Math.hypot(p2.x - p1.x, p2.y - p1.y) / step))
    for (let s = 0; s < samples; s += 1) {
      const t = t1 + ((t2 - t1) * s) / samples
      const at = (a: Point2D, b: Point2D, ta: number, tb: number): Point2D => {
        const w = (t - ta) / (tb - ta)
        return { x: a.x + (b.x - a.x) * w, y: a.y + (b.y - a.y) * w }
      }
      const a1 = at(p0, p1, t0, t1)
      const a2 = at(p1, p2, t1, t2)
      const a3 = at(p2, p3, t2, t3)
      const b1 = at(a1, a2, t0, t2)
      const b2 = at(a2, a3, t1, t3)
      out.push(at(b1, b2, t1, t2))
    }
  }
  out.push(points[points.length - 1] as Point2D)
  return out
}

/**
 * How much room to spare a point has, in metres; negative when something is too
 * close, and how far too close.
 *
 * The one measure of whether a spot will do. Asking a push whether it moved
 * cannot answer it — a push leaves a point alone both when there was nothing
 * wrong with it and when there was nothing to be done about it.
 */
export function slackAt(
  point: Point2D,
  clearanceAt: (point: Point2D) => number,
  obstacles: readonly Obstacle[],
  margin: number,
  furnitureMargin = margin,
): number {
  let slack = clearanceAt(point) - margin
  for (const obstacle of obstacles) {
    const away = Math.hypot(point.x - obstacle.at.x, point.y - obstacle.at.y)
    const spare = away - obstacle.radius - furnitureMargin
    if (spare < slack) slack = spare
  }
  return slack
}

/**
 * Pushes a point away from whatever is too close.
 *
 * Walls are read from a clearance field, which has no gradient to follow, so
 * one is sampled: how the clearance changes a short step either side says which
 * way the space opens out. Furniture is simpler — it has a centre to move
 * directly away from. A few steps is enough in a doorway and cannot spin
 * forever in a cupboard.
 */
export function pushClear(
  point: Point2D,
  clearanceAt: (point: Point2D) => number,
  obstacles: readonly Obstacle[],
  margin: number,
  /**
   * How far to stay off furniture, when that differs from the wall margin.
   *
   * It usually does. Brushing a wall reads as tight; brushing a table reads as
   * walking into it, and a table half a metre from the lens fills the frame and
   * makes the whole room look oversized.
   */
  furnitureMargin = margin,
): Point2D {
  const probe = 0.15
  // Nothing needs shifting further than the room it was asking for. A sample
  // that cannot be given that much has nowhere better to go, and letting it
  // keep looking only takes it somewhere unrelated to where the path was.
  const limit = Math.max(margin, furnitureMargin)

  let current = point
  let best = point
  let bestSlack = Number.NEGATIVE_INFINITY

  for (let step = 0; step < 12; step += 1) {
    let pushX = 0
    let pushY = 0
    let slack = clearanceAt(current) - margin
    // Kept in step with `slackAt`, which is the same sum written without the
    // pushing.

    // Everything too close at once, added up. Taking them one at a time and
    // snapping to each in turn leaves the sample wherever the last one happened
    // to put it — in a room with a hundred things in it that is nowhere in
    // particular, and the sample either side of it lands somewhere else again.
    // The path stops being a path.
    for (const obstacle of obstacles) {
      const dx = current.x - obstacle.at.x
      const dy = current.y - obstacle.at.y
      const away = Math.hypot(dx, dy)
      const want = obstacle.radius + furnitureMargin
      if (away - want < slack) slack = away - want
      if (away >= want) continue
      const into = want - away
      if (away < 1e-6) {
        pushX += into
        continue
      }
      pushX += (dx / away) * into
      pushY += (dy / away) * into
    }

    if (slack > bestSlack) {
      bestSlack = slack
      best = current
    }
    // Clear of everything, with the margin asked for.
    if (slack >= 0) return current

    if (clearanceAt(current) < margin) {
      const dx = clearanceAt({ x: current.x + probe, y: current.y }) - clearanceAt({ x: current.x - probe, y: current.y })
      const dy = clearanceAt({ x: current.x, y: current.y + probe }) - clearanceAt({ x: current.x, y: current.y - probe })
      const slope = Math.hypot(dx, dy)
      if (slope > 0) {
        pushX += (dx / slope) * probe
        pushY += (dy / slope) * probe
      }
    }

    const size = Math.hypot(pushX, pushY)
    if (size < 1e-4) break
    // Part of the way, not all of it: two things pushing from opposite sides
    // settle between them rather than batting the sample to and fro.
    const stride = Math.min(size * 0.5, probe * 2)
    let next = { x: current.x + (pushX / size) * stride, y: current.y + (pushY / size) * stride }

    const driftX = next.x - point.x
    const driftY = next.y - point.y
    const drift = Math.hypot(driftX, driftY)
    if (drift > limit) {
      next = { x: point.x + (driftX / drift) * limit, y: point.y + (driftY / drift) * limit }
    }
    current = next
  }

  // Nowhere satisfies the margin, so the best of what was tried. Carrying on
  // from the last guess instead would hand back whichever way it was heading
  // when the steps ran out.
  return best
}

/**
 * Fills in any gap that opened while points were being pushed clear.
 *
 * Pushing moves each sample on its own, and two neighbours either side of an
 * obstacle's middle get pushed to opposite sides of it. They are then far
 * apart, and the straight line a walker takes between them cuts back across the
 * thing they were pushed off. Splitting the gap and pushing the new point too
 * bends the path round instead.
 */
export function densify(
  points: readonly Point2D[],
  step: number,
  fix: (point: Point2D) => Point2D,
): Point2D[] {
  const out: Point2D[] = []
  for (const [i, point] of points.entries()) {
    out.push(point)
    const next = points[i + 1]
    if (!next) continue
    const gap = Math.hypot(next.x - point.x, next.y - point.y)
    if (gap <= step) continue
    // Bounded: a pathological push cannot turn one segment into thousands.
    const pieces = Math.min(Math.ceil(gap / step), 16)
    for (let piece = 1; piece < pieces; piece += 1) {
      const t = piece / pieces
      out.push(fix({ x: point.x + (next.x - point.x) * t, y: point.y + (next.y - point.y) * t }))
    }
  }
  return out
}

/** Running distance to each point of a path, starting at zero. */
export function arcLengths(path: readonly Point2D[]): number[] {
  const out = [0]
  for (let i = 1; i < path.length; i += 1) {
    const a = path[i - 1] as Point2D
    const b = path[i] as Point2D
    out.push((out[i - 1] ?? 0) + Math.hypot(b.x - a.x, b.y - a.y))
  }
  return out
}

/** The point a given distance along a path, interpolated between samples. */
export function pointAt(path: readonly Point2D[], lengths: readonly number[], metres: number): Point2D {
  if (path.length === 0) return { x: 0, y: 0 }
  const total = lengths[lengths.length - 1] ?? 0
  if (metres <= 0) return path[0] as Point2D
  if (metres >= total) return path[path.length - 1] as Point2D

  let low = 0
  let high = lengths.length - 1
  while (high - low > 1) {
    const mid = (low + high) >> 1
    if ((lengths[mid] ?? 0) <= metres) low = mid
    else high = mid
  }
  const a = path[low] as Point2D
  const b = path[high] as Point2D
  const span = (lengths[high] ?? 0) - (lengths[low] ?? 0)
  const t = span <= 0 ? 0 : (metres - (lengths[low] ?? 0)) / span
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
}

/**
 * Takes the kinks back out of a path that has been pushed clear.
 *
 * Every sample is pushed on its own, so a row of them threading past a table
 * comes out as a zig-zag rather than a curve — each one found its own way
 * round. Followed literally that is what makes a walk feel unsteady. Each point
 * is drawn back towards the midpoint of its neighbours, which is the straightest
 * line through them, and the move is kept only where the straighter spot sits
 * no worse than the one it replaces, so relaxing can round a corner off but
 * never cut one.
 */
export function relax(
  points: readonly Point2D[],
  /** Room to spare at a point, as `slackAt` measures it. */
  slack: (point: Point2D) => number,
  passes = 16,
  strength = 0.5,
): Point2D[] {
  const out = points.map((point) => ({ x: point.x, y: point.y }))
  for (let pass = 0; pass < passes; pass += 1) {
    for (let i = 1; i < out.length - 1; i += 1) {
      const previous = out[i - 1]
      const here = out[i]
      const next = out[i + 1]
      if (!previous || !here || !next) continue
      const candidate = {
        x: here.x + ((previous.x + next.x) / 2 - here.x) * strength,
        y: here.y + ((previous.y + next.y) / 2 - here.y) * strength,
      }
      // Clear, or at any rate no tighter than the spot being left. A room too
      // full to walk through with the margin asked for still gets a straightened
      // path rather than one frozen wherever the pushing left it.
      if (slack(candidate) < Math.min(0, slack(here)) - 1e-9) continue
      out[i] = candidate
    }
  }
  return out
}

/**
 * Lays a path out again at an even spacing, following the same line.
 *
 * Pushing, densifying and relaxing each leave the spacing uneven: samples that
 * were pushed the same way pile up on top of each other, and a gap that was
 * split once and pushed again opens back up. Every reading taken along the path
 * afterwards inherits that — a bearing across two points in the same spot is
 * meaningless, and one across a gap turns a corner all at once. The new points
 * are taken off the old line, so the route and everything it was kept clear of
 * are unchanged.
 */
export function resample(points: readonly Point2D[], step: number): Point2D[] {
  if (points.length < 2) return points.map((point) => ({ x: point.x, y: point.y }))
  const lengths = arcLengths(points)
  const total = lengths[lengths.length - 1] ?? 0
  if (total <= 0) return [{ ...points[0]! }]
  const count = Math.max(1, Math.round(total / step))
  const out: Point2D[] = []
  for (let i = 0; i <= count; i += 1) out.push(pointAt(points, lengths, (total * i) / count))
  return out
}

/**
 * The compass bearing to walk at each point of a path, smoothed along it.
 *
 * Aiming at a point some distance ahead looks right until the path doubles
 * back, and then that point is level with the walker or behind them, and the
 * direction to it flips end to end between one sample and the next. Bearings do
 * not have that failure: unrolled so they run continuously instead of wrapping
 * at half a turn, they can be averaged like any other series, and a hairpin
 * comes out as a turn spread over the metres around it.
 *
 * The window only looks forward, which both smooths the bearing and leads it —
 * the turn starts before the corner does, the way a walker's does.
 */
export function headings(
  path: readonly Point2D[],
  lengths: readonly number[],
  window: number,
): number[] {
  const count = path.length
  if (count < 2) return new Array(count).fill(0)

  const unrolled: number[] = []
  for (let i = 0; i < count; i += 1) {
    const back = path[Math.max(0, i - 1)]
    const forward = path[Math.min(count - 1, i + 1)]
    if (!back || !forward) continue
    const bearing = Math.atan2(forward.y - back.y, forward.x - back.x)
    const previous = unrolled[i - 1]
    if (previous === undefined) {
      unrolled.push(bearing)
      continue
    }
    // Carry on from the last one by the shortest step, so the series never
    // jumps a full turn where the raw angle wraps.
    const step = bearing - previous
    unrolled.push(previous + Math.atan2(Math.sin(step), Math.cos(step)))
  }

  // Read off in samples rather than metres, because the window has to be the
  // same width at the end of the path as in the middle of it. Stopping the
  // average at the last sample narrows it to nothing over the closing metres,
  // and the bearing there goes from smoothed to raw just as the walk arrives.
  // Running off the end holds the last bearing instead, which is the path
  // carrying straight on.
  const total = lengths[lengths.length - 1] ?? 0
  const spacing = total > 0 ? total / (unrolled.length - 1) : window
  // Half the window, twice over. One pass of a plain average is smooth in value
  // but not in rate: a bearing leaves the window as abruptly as it entered, so
  // the averaged series bends at every sample, and the camera reading it bends
  // with it. Two narrower passes come to the same width and bend nowhere.
  const reach = Math.max(1, Math.round(window / 2 / Math.max(spacing, 1e-6)))
  let smoothed = unrolled
  for (let pass = 0; pass < 2; pass += 1) {
    const next: number[] = []
    for (let i = 0; i < smoothed.length; i += 1) {
      let sum = 0
      for (let j = 0; j <= reach; j += 1) sum += smoothed[Math.min(smoothed.length - 1, i + j)] ?? 0
      next.push(sum / (reach + 1))
    }
    smoothed = next
  }
  return smoothed
}

/** The smoothed bearing a given distance along the path. */
export function headingAt(
  bearings: readonly number[],
  lengths: readonly number[],
  metres: number,
): number {
  if (bearings.length === 0) return 0
  const last = bearings.length - 1
  if (metres <= 0) return bearings[0] ?? 0
  if (metres >= (lengths[last] ?? 0)) return bearings[last] ?? 0
  for (let i = 0; i < last; i += 1) {
    const from = lengths[i] ?? 0
    const to = lengths[i + 1] ?? 0
    if (metres > to) continue
    const span = to - from
    const t = span <= 0 ? 0 : (metres - from) / span
    // Unrolled, so these interpolate as plain numbers.
    return (bearings[i] ?? 0) + ((bearings[i + 1] ?? 0) - (bearings[i] ?? 0)) * t
  }
  return bearings[last] ?? 0
}
