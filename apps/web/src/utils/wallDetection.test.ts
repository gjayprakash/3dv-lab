import { describe, expect, it } from 'vitest'
import type { Point2D } from '../types'
import {
  detectWalls,
  detectWallsDetailed,
  type StyledPath,
  type TextLabel,
  type WallCandidate,
  type WallOutline,
} from './wallDetection'

/**
 * A dimensioned concept plan, laid out like the one that broke the parser: a
 * heavy outer wall, three heavy partitions, six rooms drawn as thin filled
 * rectangles a hair inside them, a stage and an aisle floating in the hall,
 * tables with chairs, plants, two entrances (erased through the wall, with
 * swings and leaves drawn over), dimension lines on every side, a legend with
 * sample strokes, and a north arrow. Page units, y up. Only the walls should
 * survive.
 */

const INK = 0.17
const GOLD = 0.56
const GREY = 0.45
const GREEN = 0.45
const PAPER = 0.97
const BEIGE = 0.92

function styled(points: Point2D[], overrides: Partial<StyledPath> = {}): StyledPath {
  return {
    points,
    closed: false,
    curved: false,
    stroked: true,
    filled: false,
    lineWidth: 0.7,
    strokeLuminance: GREY,
    fillLuminance: 1,
    dashed: false,
    ...overrides,
  }
}

const line = (x0: number, y0: number, x1: number, y1: number, lineWidth: number, luminance: number): StyledPath =>
  styled([{ x: x0, y: y0 }, { x: x1, y: y1 }], { lineWidth, strokeLuminance: luminance })

const rect = (x0: number, y0: number, x1: number, y1: number, overrides: Partial<StyledPath> = {}): StyledPath =>
  styled([{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }], { closed: true, ...overrides })

function arcPoints(cx: number, cy: number, r: number, from: number, to: number, steps: number): Point2D[] {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const angle = from + ((to - from) * i) / steps
    return { x: cx + r * Math.cos(angle), y: cy + r * Math.sin(angle) }
  })
}

const circle = (cx: number, cy: number, r: number, overrides: Partial<StyledPath> = {}): StyledPath =>
  styled(arcPoints(cx, cy, r, 0, 2 * Math.PI, 32).slice(0, 32), { closed: true, curved: true, ...overrides })

const arc = (cx: number, cy: number, r: number, from: number, to: number, overrides: Partial<StyledPath> = {}): StyledPath =>
  styled(arcPoints(cx, cy, r, from, to, 8), { curved: true, ...overrides })

/** A round table with eight chairs. */
function table(cx: number, cy: number): StyledPath[] {
  const out = [circle(cx, cy, 13, { lineWidth: 0.8, strokeLuminance: INK, filled: true, fillLuminance: 1 })]
  for (let k = 0; k < 8; k++) {
    const angle = (k * Math.PI) / 4
    out.push(circle(cx + 19 * Math.cos(angle), cy + 19 * Math.sin(angle), 3.2, { lineWidth: 0.8, strokeLuminance: GOLD, filled: true, fillLuminance: BEIGE }))
  }
  return out
}

/** A potted plant: eight short strokes about a filled dot. */
function plant(cx: number, cy: number): StyledPath[] {
  const out: StyledPath[] = []
  for (let k = 0; k < 8; k++) {
    const angle = (k * Math.PI) / 4
    out.push(line(cx, cy, cx + 6 * Math.cos(angle), cy + 6 * Math.sin(angle), 0.7, GREEN))
  }
  out.push(circle(cx, cy, 1.5, { stroked: false, filled: true, fillLuminance: GREEN }))
  return out
}

/** A dimension line with end ticks and extension lines back to the building. */
function dimension(x0: number, y0: number, x1: number, y1: number, tick: number): StyledPath[] {
  const vertical = x0 === x1
  return [
    line(x0, y0, x1, y1, 0.6, GREY),
    vertical ? line(x0 - 3, y0, x0 + 3, y0, 0.6, GREY) : line(x0, y0 - 3, x0, y0 + 3, 0.6, GREY),
    vertical ? line(x1 - 3, y1, x1 + 3, y1, 0.6, GREY) : line(x1, y1 - 3, x1, y1 + 3, 0.6, GREY),
    vertical ? line(tick, y0, x0, y0, 0.4, GREY) : line(x0, tick, x0, y0, 0.4, GREY),
    vertical ? line(tick, y1, x1, y1, 0.4, GREY) : line(x1, tick, x1, y1, 0.4, GREY),
  ]
}

const OUTLINE = { x0: 107.7, y0: 119.1, x1: 842.5, y1: 670.1 }
const ROOM: Partial<StyledPath> = { lineWidth: 0.8, strokeLuminance: GOLD, filled: true, fillLuminance: BEIGE }

function venue(): { paths: StyledPath[]; labels: TextLabel[] } {
  const paths: StyledPath[] = [
    // The paper.
    rect(0, 0, 1190.6, 841.9, { stroked: false, filled: true, fillLuminance: PAPER }),
    // The building: outer wall and three partitions, heavy and dark.
    rect(OUTLINE.x0, OUTLINE.y0, OUTLINE.x1, OUTLINE.y1, { lineWidth: 2.3, strokeLuminance: INK }),
    line(214.9, 119.1, 214.9, 670.1, 2, INK),
    line(643.5, 119.1, 643.5, 670.1, 2, INK),
    line(750.6, 119.1, 750.6, 670.1, 2, INK),
    // Rooms, drawn three points inside the walls they sit against.
    rect(110.7, 563.0, 211.9, 667.1, ROOM), // bridal room
    rect(110.7, 455.8, 211.9, 560.0, ROOM), // family lounge
    rect(110.7, 122.1, 211.9, 226.2, ROOM), // restrooms
    rect(646.5, 563.0, 839.5, 667.1, ROOM), // catering
    rect(646.5, 198.6, 747.6, 379.3, ROOM), // dining area
    rect(646.5, 122.1, 747.6, 195.6, ROOM), // photo booth
    // The stage and its front edge, the aisle: furniture, floating in the hall.
    rect(306.7, 529.7, 551.6, 652.1, { lineWidth: 1.3, strokeLuminance: INK, filled: true, fillLuminance: 0.9 }),
    line(306.7, 523.7, 551.6, 523.7, 1.2, GOLD),
    rect(398.6, 147.1, 459.8, 511.7, { lineWidth: 0.9, strokeLuminance: GOLD, filled: true, fillLuminance: BEIGE }),
    // Counters in the bridal room and the lounge.
    rect(117.7, 635.1, 143.7, 645.1, { lineWidth: 0.7, strokeLuminance: GOLD, filled: true, fillLuminance: 1 }),
    line(121.7, 642.1, 139.7, 642.1, 0.6, GOLD),
    rect(117.7, 420.8, 143.7, 430.8, { lineWidth: 0.7, strokeLuminance: GOLD, filled: true, fillLuminance: 1 }),
    line(121.7, 427.8, 139.7, 427.8, 0.6, GOLD),
    ...table(249.9, 464.7),
    ...table(608.5, 464.7),
    ...table(249.9, 324.7),
    ...table(679.0, 235.6),
    ...plant(229.9, 544.7),
    ...plant(628.5, 544.7),
    ...plant(229.9, 157.1),
    // The entrances: the wall erased in paper colour, a threshold line, a
    // swing (two for the double door) and a leaf standing open.
    line(143.3, 119.1, 179.3, 119.1, 4, PAPER),
    line(407.2, 119.1, 451.2, 119.1, 4, PAPER),
    line(143.3, 119.1, 161.3, 119.1, 0.7, GREY),
    arc(143.3, 119.1, 18, 0, Math.PI / 2, { lineWidth: 0.7, strokeLuminance: GREY }),
    line(407.2, 119.1, 429.2, 119.1, 0.7, GREY),
    line(407.2, 119.1, 407.2, 141.1, 0.7, GREY),
    arc(407.2, 119.1, 22, 0, Math.PI / 2, { lineWidth: 0.7, strokeLuminance: GREY }),
    arc(407.2, 119.1, 22, Math.PI / 2, Math.PI, { lineWidth: 0.7, strokeLuminance: GREY }),
    // Dimensions: overall width and depth, the bays along the top, the rooms
    // down the right.
    ...dimension(107.7, 695.1, 842.5, 695.1, 670.1),
    ...dimension(107.7, 680.1, 214.9, 680.1, 670.1),
    ...dimension(214.9, 680.1, 643.5, 680.1, 670.1),
    ...dimension(643.5, 680.1, 750.6, 680.1, 670.1),
    ...dimension(750.6, 680.1, 842.5, 680.1, 670.1),
    ...dimension(89.7, 119.1, 89.7, 670.1, 107.7),
    ...dimension(860.5, 563.0, 860.5, 670.1, 842.5),
    ...dimension(852.5, 198.6, 852.5, 382.3, 842.5),
    ...dimension(852.5, 119.1, 852.5, 195.6, 842.5),
    // The legend, with a sample of each line style.
    rect(941.1, 136.1, 1139.5, 348.7, { lineWidth: 0.8, strokeLuminance: GOLD, filled: true, fillLuminance: 1 }),
    line(958.1, 292.0, 997.8, 292.0, 2.3, INK),
    line(958.1, 263.6, 997.8, 263.6, 1.0, GOLD),
    rect(958.1, 232.3, 997.8, 238.3, { lineWidth: 0.8, strokeLuminance: INK, filled: true, fillLuminance: 0.9 }),
    circle(978.0, 206.9, 4, { lineWidth: 0.8, strokeLuminance: INK, filled: true, fillLuminance: 1 }),
    ...plant(978.0, 178.6),
    // The north arrow.
    line(1105.5, 693.2, 1105.5, 708.2, 1.0, INK),
    styled([{ x: 1105.5, y: 711.2 }, { x: 1101.5, y: 707.2 }, { x: 1109.5, y: 707.2 }], { closed: true, curved: true, stroked: false, filled: true, fillLuminance: INK }),
  ]

  const labels: TextLabel[] = [
    { text: '24.00 m', x: 475.05, y: 702.85, height: 7.5 },
    { text: '3.50 m', x: 161.25, y: 687.85, height: 7.5 },
    { text: '14.00 m', x: 429.15, y: 687.85, height: 7.5 },
    { text: '3.50 m', x: 697.05, y: 687.85, height: 7.5 },
    { text: '3.00 m', x: 796.55, y: 687.85, height: 7.5 },
    { text: '18.00 m', x: 80.95, y: 394.55, height: 7.5 },
    { text: '3.50 m', x: 851.75, y: 616.55, height: 7.5 },
    { text: '6.00 m', x: 843.75, y: 290.45, height: 7.5 },
    { text: '2.50 m', x: 843.75, y: 157.35, height: 7.5 },
    ...roomLabels(),
    { text: 'WEDDING VENUE FLOOR PLAN', x: 250, y: 785, height: 22 },
    { text: 'External wall', x: 1040, y: 292, height: 8 },
    { text: 'Approx. built-up area: 432 sq. m', x: 1040, y: 160, height: 8 },
  ]
  return { paths, labels }
}

/** Labels that name a room's size, which is not the length of any one line. */
function roomLabels(): TextLabel[] {
  return [
    { text: '3.00 × 3.50 m', x: 161.25, y: 169.85, height: 6.5 },
    { text: '3.50 × 3.00 m', x: 697.05, y: 611.75, height: 6.5 },
    { text: '8.00 × 4.00 m', x: 429.15, y: 583.65, height: 7.5 },
    { text: '2.00 m', x: 429.2, y: 322.9, height: 7 },
  ]
}

/** True scale of the drawing: the 24 m width spans the outline. */
const TRUE_SCALE = 24 / (OUTLINE.x1 - OUTLINE.x0)

interface Segment {
  readonly a: Point2D
  readonly b: Point2D
}

function segmentsOf(walls: readonly WallOutline[]): Segment[] {
  const out: Segment[] = []
  for (const wall of walls) {
    const count = wall.points.length
    const limit = wall.closed ? count : count - 1
    for (let i = 0; i < limit; i++) out.push({ a: wall.points[i] as Point2D, b: wall.points[(i + 1) % count] as Point2D })
  }
  return out
}

/** Whether a horizontal segment at `y` spans across `x`. */
function coversX(segment: Segment, x: number, y: number, slack = 1): boolean {
  if (Math.abs(segment.a.y - y) > slack || Math.abs(segment.b.y - y) > slack) return false
  return Math.min(segment.a.x, segment.b.x) <= x && Math.max(segment.a.x, segment.b.x) >= x
}

function coversY(segment: Segment, x: number, y: number): boolean {
  if (Math.abs(segment.a.x - x) > 1 || Math.abs(segment.b.x - x) > 1) return false
  return Math.min(segment.a.y, segment.b.y) <= y && Math.max(segment.a.y, segment.b.y) >= y
}

const inside = (p: Point2D, x0: number, y0: number, x1: number, y1: number): boolean => p.x > x0 && p.x < x1 && p.y > y0 && p.y < y1

describe('detectWalls — a dimensioned concept plan', () => {
  const { paths, labels } = venue()
  const result = detectWalls(paths, labels)
  const points = result.walls.flatMap((wall) => wall.points)
  const segments = segmentsOf(result.walls)

  it('finds the building and nothing on the sheet around it', () => {
    expect(result.envelope).not.toBeNull()
    const box = result.envelope as NonNullable<typeof result.envelope>
    expect(box.minX).toBeCloseTo(OUTLINE.x0, 0)
    expect(box.maxX).toBeCloseTo(OUTLINE.x1, 0)
    expect(box.minY).toBeCloseTo(OUTLINE.y0, 0)
    expect(box.maxY).toBeCloseTo(OUTLINE.y1, 0)
    for (const p of points) {
      expect(p.x).toBeGreaterThanOrEqual(OUTLINE.x0 - 1)
      expect(p.x).toBeLessThanOrEqual(OUTLINE.x1 + 1)
      expect(p.y).toBeGreaterThanOrEqual(OUTLINE.y0 - 1)
      expect(p.y).toBeLessThanOrEqual(OUTLINE.y1 + 1)
    }
  })

  it('keeps the partitions and drops the stage, the aisle, the tables and the plants', () => {
    // The three heavy partitions, wall to wall.
    for (const x of [214.9, 643.5, 750.6]) {
      expect(segments.some((s) => coversY(s, x, 300) && coversY(s, x, 650))).toBe(true)
    }
    // The wall between the bridal room and the lounge, from the outer wall to
    // the partition — drawn twice three points apart, kept once at either line.
    expect(segments.some((s) => coversX(s, 150, 561.5, 2) && coversX(s, 210, 561.5, 2))).toBe(true)
    // Nothing inside the stage or the aisle.
    for (const p of points) {
      expect(inside(p, 310, 533, 548, 649)).toBe(false)
      expect(inside(p, 402, 151, 456, 508)).toBe(false)
      // Nor at a table or a plant.
      expect(Math.hypot(p.x - 249.9, p.y - 464.7)).toBeGreaterThan(25)
      expect(Math.hypot(p.x - 229.9, p.y - 544.7)).toBeGreaterThan(8)
    }
    expect(result.walls.length).toBeGreaterThanOrEqual(10)
    expect(result.walls.length).toBeLessThanOrEqual(16)
  })

  it('draws a room outline once where it runs along a heavier wall', () => {
    // Exactly one stretch of wall on the outer wall's left line, and one on the
    // partition beside the bridal room: the rooms' own edges there are gone.
    const onLeft = segments.filter((s) => Math.abs(s.a.x - OUTLINE.x0) <= 1 && Math.abs(s.b.x - OUTLINE.x0) <= 1)
    expect(onLeft).toHaveLength(1)
    const onPartition = segments.filter((s) => Math.abs(s.a.x - 214.9) <= 1 && Math.abs(s.b.x - 214.9) <= 1)
    expect(onPartition).toHaveLength(1)
  })

  it('cuts both entrances out of the bottom wall and takes the door drawings with them', () => {
    expect(result.openings).toBe(2)
    // The wall is gone where the drawing erased it...
    expect(segments.some((s) => coversX(s, 160, OUTLINE.y0))).toBe(false)
    expect(segments.some((s) => coversX(s, 430, OUTLINE.y0))).toBe(false)
    // ...and still there either side and between.
    expect(segments.some((s) => coversX(s, 120, OUTLINE.y0))).toBe(true)
    expect(segments.some((s) => coversX(s, 300, OUTLINE.y0))).toBe(true)
    expect(segments.some((s) => coversX(s, 600, OUTLINE.y0))).toBe(true)
    // The leaf standing open at the main entrance is not a wall.
    expect(points.some((p) => Math.abs(p.x - 407.2) < 1 && Math.abs(p.y - 141.1) < 1)).toBe(false)
  })

  it('reads the scale off the dimension labels', () => {
    expect(result.metersPerUnit).not.toBeNull()
    expect(Math.abs((result.metersPerUnit as number) / TRUE_SCALE - 1)).toBeLessThan(0.01)
  })

  it('does not take a room size or the stage size for a scale', () => {
    expect(detectWalls(paths, roomLabels()).metersPerUnit).toBeNull()
  })
})

describe('detectWalls — a plain plan', () => {
  // One heavy outline, thin partitions meeting it, one door swing, no text.
  const outline = rect(0, 0, 492, 372, { lineWidth: 2, strokeLuminance: 0 })
  const partitions = [
    line(200, 0, 200, 150, 1, 0),
    line(200, 150, 350, 150, 1, 0),
    line(350, 150, 350, 372, 1, 0),
  ]
  const swing = arc(120, 0, 40, 0, Math.PI / 2, { lineWidth: 0.5, strokeLuminance: 0 })
  const result = detectWalls([outline, ...partitions, swing], [])
  const segments = segmentsOf(result.walls)

  it('keeps the outline and every partition', () => {
    expect(segments.some((s) => coversY(s, 200, 75))).toBe(true)
    expect(segments.some((s) => coversX(s, 275, 150))).toBe(true)
    expect(segments.some((s) => coversY(s, 350, 300))).toBe(true)
    expect(segments.some((s) => coversY(s, 0, 200))).toBe(true)
    expect(segments.some((s) => coversY(s, 492, 200))).toBe(true)
  })

  it('opens the wall between the hinge and the swing', () => {
    expect(result.openings).toBe(1)
    expect(segments.some((s) => coversX(s, 140, 0))).toBe(false)
    expect(segments.some((s) => coversX(s, 100, 0))).toBe(true)
    expect(segments.some((s) => coversX(s, 180, 0))).toBe(true)
  })

  it('has no scale to offer without labels', () => {
    expect(result.metersPerUnit).toBeNull()
  })
})

describe('detectWalls — edge cases', () => {
  it('returns nothing for a page of curves', () => {
    const result = detectWalls([circle(100, 100, 30), circle(200, 100, 30)], [])
    expect(result.walls).toHaveLength(0)
    expect(result.envelope).toBeNull()
  })

  it('does not let a table touching a wall drag the rest of the furniture in', () => {
    const outline = rect(0, 0, 400, 300, { lineWidth: 2, strokeLuminance: 0 })
    const against = rect(0, 100, 40, 160, { lineWidth: 0.5, strokeLuminance: 0 }) // a counter against the wall
    const floating = rect(150, 100, 250, 200, { lineWidth: 0.5, strokeLuminance: 0 })
    const result = detectWalls([outline, against, floating], [])
    const points = result.walls.flatMap((wall) => wall.points)
    expect(points.some((p) => inside(p, 149, 99, 251, 201))).toBe(false)
  })
})

describe('detectWallsDetailed — every path accounted for', () => {
  const { paths, labels } = venue()
  const detailed = detectWallsDetailed(paths, labels)
  const { candidates } = detailed

  /** The candidate whose bbox is (nearly) the given one. */
  const at = (x0: number, y0: number, x1: number, y1: number): WallCandidate => {
    const found = candidates.find(
      (c) => Math.abs(c.bbox.minX - x0) < 0.6 && Math.abs(c.bbox.minY - y0) < 0.6 && Math.abs(c.bbox.maxX - x1) < 0.6 && Math.abs(c.bbox.maxY - y1) < 0.6,
    )
    if (!found) throw new Error(`no candidate at ${x0},${y0}-${x1},${y1}`)
    return found
  }

  it('lists one candidate per painted path, in input order', () => {
    expect(candidates).toHaveLength(paths.length)
    candidates.forEach((candidate, index) => expect(candidate.id).toBe(index))
  })

  it('agrees with detectWalls on the walls', () => {
    const plain = detectWalls(paths, labels)
    expect(detailed.walls).toEqual(plain.walls)
    expect(detailed.openings).toBe(plain.openings)
    expect(detailed.metersPerUnit).toBe(plain.metersPerUnit)
  })

  it('keeps the outer wall as a heavy, attached candidate', () => {
    const outline = at(OUTLINE.x0, OUTLINE.y0, OUTLINE.x1, OUTLINE.y1)
    expect(outline).toMatchObject({ kept: true, widthClass: 'heavy', attached: true, insideEnvelope: true })
    expect(outline.rejectReason).toBeUndefined()
  })

  it('rejects the stage as floating furniture, inside the room', () => {
    const stage = at(306.7, 529.7, 551.6, 652.1)
    expect(stage).toMatchObject({ kept: false, rejectReason: 'floating', attached: false, insideEnvelope: true, widthClass: 'medium' })
  })

  it('rejects a dimension line with its ticks and extension lines before they can attach', () => {
    const dimension = at(107.7, 695.1, 842.5, 695.1)
    expect(dimension).toMatchObject({ kept: false, rejectReason: 'dimension', attached: false })
    // Two labels sit within reach of the long line; the one on the left is nearer.
    expect(['24.00 m', '3.50 m']).toContain(dimension.nearestText)
    expect(at(89.7, 119.1, 89.7, 670.1)).toMatchObject({ rejectReason: 'dimension', nearestText: '18.00 m' })
    // The extension line from the wall's corner down to it, and the tick at its end.
    expect(at(107.7, 670.1, 107.7, 695.1).rejectReason).toBe('dimension')
    expect(at(107.7, 692.1, 107.7, 698.1).rejectReason).toBe('dimension')
  })

  it('names why a chair, an erasure and a door leaf are not walls', () => {
    const chair = candidates.find((c) => c.curved && c.lengthUnits < 25 && c.bbox.minX > 220 && c.bbox.minX < 280)
    expect(chair?.rejectReason).toBe('curved')
    expect(at(143.3, 119.1, 179.3, 119.1).rejectReason).toBe('paper')
    expect(at(407.2, 119.1, 407.2, 141.1)).toMatchObject({ kept: false, rejectReason: 'door-leaf', attached: true })
  })

  it('keeps one of two rooms drawn on the same line and calls the other a duplicate', () => {
    const bridal = at(110.7, 563.0, 211.9, 667.1)
    const lounge = at(110.7, 455.8, 211.9, 560.0)
    expect([bridal.kept, lounge.kept].filter(Boolean)).toHaveLength(1)
    const dropped = bridal.kept ? lounge : bridal
    expect(dropped.rejectReason).toBe('duplicate')
  })

  it('names a kept candidate for every wall', () => {
    expect(detailed.wallSources).toHaveLength(detailed.walls.length)
    for (const sources of detailed.wallSources) {
      expect(sources).toHaveLength(1)
      expect(candidates[sources[0] as number]?.kept).toBe(true)
    }
    const outlineId = at(OUTLINE.x0, OUTLINE.y0, OUTLINE.x1, OUTLINE.y1).id
    expect(detailed.wallSources.filter((sources) => sources[0] === outlineId).length).toBeGreaterThanOrEqual(2)
  })
})

/**
 * What the print does not show must not become walls: a legend a generator
 * parked beyond the page edge, the leader that points at it, the strip of
 * measurements under the plan. And what the print does show as a wall must
 * survive even when it is annotated like a measurement.
 */
describe('detectWallsDetailed — only what the print shows', () => {
  const PAGE = { minX: 0, minY: 0, maxX: 600, maxY: 400 }
  const hall = (): StyledPath => rect(100, 100, 500, 300, { lineWidth: 2.4, strokeLuminance: INK })
  /** Ends of the outline's walls, in wall coordinates: nothing may lie beyond them. */
  const withinHall = (walls: readonly WallOutline[]): boolean =>
    walls.flatMap((wall) => wall.points).every((p) => inside(p, 99, 99, 501, 301))

  it('drops a legend drawn beyond the page and the leader that points at it', () => {
    const legend = rect(620, 150, 760, 250, { lineWidth: 2.4, strokeLuminance: INK })
    const leader = line(500, 200, 620, 200, 2.4, INK)
    const { walls, envelope, candidates } = detectWallsDetailed([hall(), legend, leader], [], { page: PAGE })
    expect(candidates[1]?.rejectReason).toBe('off-page')
    expect(candidates[2]).toMatchObject({ kept: false, rejectReason: 'outside-envelope', attached: true })
    expect(envelope).toEqual({ minX: 100, minY: 100, maxX: 500, maxY: 300 })
    expect(withinHall(walls)).toBe(true)
  })

  it('does not let a leader to a note stretch the building, even without a page box', () => {
    // Drawn in wall weight, from the outline to the text it points at: a stub with a free end.
    const leader = line(500, 200, 560, 200, 2.4, INK)
    const { walls, envelope, candidates } = detectWallsDetailed([hall(), leader], [{ text: 'SEE NOTE 3', x: 575, y: 200, height: 8 }])
    expect(candidates[1]).toMatchObject({ kept: false, rejectReason: 'outside-envelope', attached: true, nearestText: 'SEE NOTE 3' })
    expect(envelope).toEqual({ minX: 100, minY: 100, maxX: 500, maxY: 300 })
    expect(withinHall(walls)).toBe(true)
  })

  it('takes a measurement strip out whole — line, ticks, extension lines — and reads the scale from it', () => {
    const paths = [hall(), ...dimension(100, 340, 500, 340, 300), ...dimension(60, 100, 60, 300, 100)]
    const labels: TextLabel[] = [
      { text: '8.00 m', x: 300, y: 332, height: 8 },
      { text: '4.00 m', x: 52, y: 200, height: 8 },
    ]
    const { walls, metersPerUnit, candidates } = detectWallsDetailed(paths, labels)
    expect(metersPerUnit).toBeCloseTo(0.02, 6)
    for (const candidate of candidates.slice(1)) expect(candidate.rejectReason).toBe('dimension')
    expect(withinHall(walls)).toBe(true)
  })

  it('keeps a thin partition annotated with its length: a label alone does not make a measurement', () => {
    const partition = line(300, 100, 300, 300, 0.6, INK)
    const paths = [hall(), partition, ...dimension(100, 340, 500, 340, 300), ...dimension(60, 100, 60, 300, 100)]
    const labels: TextLabel[] = [
      { text: '8.00 m', x: 300, y: 332, height: 8 },
      { text: '4.00 m', x: 52, y: 200, height: 8 },
      { text: '4.00 m', x: 308, y: 200, height: 8 },
    ]
    const { walls, metersPerUnit, candidates } = detectWallsDetailed(paths, labels)
    expect(metersPerUnit).toBeCloseTo(0.02, 6)
    expect(candidates[1]).toMatchObject({ kept: true, widthClass: 'thin' })
    expect(walls.some((wall) => wall.points.every((p) => Math.abs(p.x - 300) < 0.01))).toBe(true)
  })
})
