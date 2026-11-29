import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import type { CleanupResult } from '@venue/shared'
import { parseFloorPlanPdf } from '../pdfParser'
import { FINAL_REJECTIONS, segmentsOf, type DetailedDetection, type WallOutline } from '../wallDetection'
import {
  MAX_MOVE_M,
  applyVerdicts,
  cutOpenings,
  diffPlans,
  standardize,
  toCleanupCandidates,
  type CleanedWalls,
} from './applyCleanup'

/** How far the farthest vertex of `after` is from any vertex of `before`, page units. */
function maxVertexDrift(before: readonly WallOutline[], after: readonly WallOutline[]): number {
  const drawn = before.flatMap((wall) => wall.points)
  let worst = 0
  for (const wall of after) {
    for (const point of wall.points) {
      let nearest = Infinity
      for (const original of drawn) nearest = Math.min(nearest, Math.hypot(point.x - original.x, point.y - original.y))
      worst = Math.max(worst, nearest)
    }
  }
  return worst
}

// pdf.js runs on its legacy build in Node, needs no worker file there, and is
// pointed at its bundled standard fonts so reading the text layer stays quiet.
vi.mock('../pdfWorker', () => ({}))
vi.mock('pdfjs-dist', async () => {
  const legacy = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const standardFontDataUrl = fileURLToPath(new URL('../../../../../node_modules/pdfjs-dist/standard_fonts/', import.meta.url))
  return {
    ...legacy,
    getDocument: (params: Parameters<typeof legacy.getDocument>[0]) =>
      legacy.getDocument({ ...(params as object), standardFontDataUrl } as Parameters<typeof legacy.getDocument>[0]),
  }
})

const PLAN = new Uint8Array(readFileSync(fileURLToPath(new URL('../__fixtures__/wedding-venue-plan.pdf', import.meta.url))))
/** A hall with a measurement strip under it and a legend parked beyond the page's right edge. */
const BANQUET = new Uint8Array(readFileSync(fileURLToPath(new URL('../__fixtures__/banquet-hall-plan.pdf', import.meta.url))))

async function parsed(bytes: Uint8Array = PLAN): Promise<{ detection: DetailedDetection; scale: number }> {
  const result = await parseFloorPlanPdf(bytes, { detailed: true })
  if (!result.detection) throw new Error('no detection')
  return { detection: result.detection, scale: result.scale }
}

const empty = (partial: Partial<CleanupResult> = {}): CleanupResult => ({
  verdicts: [],
  openings: [],
  scaleHint: null,
  notes: '',
  confidence: 1,
  ...partial,
})

/** A candidate whose bbox is (nearly) the given one, in page units. */
function candidateAt(detection: DetailedDetection, x0: number, y0: number, x1: number, y1: number): number {
  const found = detection.candidates.find(
    (c) => Math.abs(c.bbox.minX - x0) < 0.6 && Math.abs(c.bbox.minY - y0) < 0.6 && Math.abs(c.bbox.maxX - x1) < 0.6 && Math.abs(c.bbox.maxY - y1) < 0.6,
  )
  if (!found) throw new Error(`no candidate at ${x0},${y0}-${x1},${y1}`)
  return found.id
}

const coversY = (wall: WallOutline, x: number, y: number, slack: number): boolean =>
  segmentsOf(wall).some(
    (s) => Math.abs(s.a.x - x) <= slack && Math.abs(s.b.x - x) <= slack && Math.min(s.a.y, s.b.y) <= y && Math.max(s.a.y, s.b.y) >= y,
  )

describe('applyVerdicts', () => {
  it('drops a wall the model calls furniture and keeps everything it did not mention', async () => {
    const { detection } = await parsed()
    // The catering room's inner edge is a wall the detector kept.
    const catering = candidateAt(detection, 646.5, 563.0, 839.5, 667.1)
    const before = detection.walls.length
    const cleaned = applyVerdicts(detection, empty({ verdicts: [{ id: catering, role: 'furniture', keep: false }] }))
    expect(cleaned.walls.length).toBe(before - 1)
    expect(cleaned.sources.flat()).not.toContain(catering)
    // Nothing else moved: the remaining walls are the detector's, as they were.
    for (const wall of cleaned.walls) expect(detection.walls).toContainEqual(wall)
  })

  it('admits a rejected candidate the model keeps, as drawn', async () => {
    const { detection } = await parsed()
    const stage = candidateAt(detection, 306.7, 529.7, 551.6, 652.1)
    expect(detection.candidates[stage]?.kept).toBe(false)
    const cleaned = applyVerdicts(detection, empty({ verdicts: [{ id: stage, role: 'wall', keep: true }] }))
    expect(cleaned.walls.length).toBe(detection.walls.length + 1)
    const added = cleaned.walls[cleaned.walls.length - 1]
    expect(added?.points).toEqual(detection.candidates[stage]?.points)
  })

  it('never admits a measurement or an off-page stroke, whatever the model says of it', async () => {
    const { detection } = await parsed(BANQUET)
    // The "36.00 m OVERALL HALL WIDTH" line under the hall, and a legend box beyond the page.
    const width = candidateAt(detection, 115, 100, 1135, 100)
    const legend = candidateAt(detection, 1192.2, 220, 1447, 362)
    expect(detection.candidates[width]?.rejectReason).toBe('dimension')
    expect(detection.candidates[legend]?.rejectReason).toBe('off-page')
    const cleaned = applyVerdicts(
      detection,
      empty({ verdicts: [{ id: width, role: 'wall', keep: true }, { id: legend, role: 'wall', keep: true }] }),
    )
    expect(cleaned.walls).toEqual(detection.walls)
    expect(cleaned.sources.flat()).not.toContain(width)
    expect(cleaned.sources.flat()).not.toContain(legend)
  })

  it('does not ask the model about what no verdict could change', async () => {
    const { detection, scale } = await parsed(BANQUET)
    const final = new Set(detection.candidates.filter((c) => c.rejectReason && FINAL_REJECTIONS.has(c.rejectReason)).map((c) => c.id))
    expect(final.size).toBeGreaterThan(40)
    const list = toCleanupCandidates(detection, scale, 400)
    expect(list.some((c) => final.has(c.id))).toBe(false)
    expect(list.length).toBe(detection.candidates.length - final.size)
  })

  it('ranks candidates for the model with curves last and the list capped', async () => {
    const { detection, scale } = await parsed()
    const list = toCleanupCandidates(detection, scale, 40)
    expect(list).toHaveLength(40)
    expect(list.every((c) => !c.curved)).toBe(true)
    expect(list[0]?.kept).toBe(true)
    expect(list[0]?.lengthMetres).toBeGreaterThan(50)
  })
})

describe('cutOpenings', () => {
  it('cuts an entrance of the named width where the model points, on the right wall', async () => {
    const { detection, scale } = await parsed()
    const partition = candidateAt(detection, 214.9, 119.1, 214.9, 670.1)
    const base = applyVerdicts(detection, empty())
    const cleaned = cutOpenings(
      base,
      [{ candidateId: partition, alongFraction: 0.5, widthMetres: 1.8, kind: 'entrance', label: 'ENTRANCE' }],
      detection.candidates,
      scale,
    )
    // Halfway along the partition is y = 394.6; the wall is gone there and present either side.
    const pieces = cleaned.walls.filter((_, index) => (cleaned.sources[index] ?? []).includes(partition))
    expect(pieces).toHaveLength(2)
    expect(pieces.some((wall) => coversY(wall, 214.9, 394.6, 0.5))).toBe(false)
    expect(pieces.some((wall) => coversY(wall, 214.9, 200, 0.5))).toBe(true)
    expect(pieces.some((wall) => coversY(wall, 214.9, 600, 0.5))).toBe(true)
    const ends = pieces.flatMap((wall) => wall.points.map((p) => p.y)).filter((y) => y > 300 && y < 500).sort((a, b) => a - b)
    const gapMetres = ((ends[1] ?? 0) - (ends[0] ?? 0)) * scale
    expect(gapMetres).toBeCloseTo(1.8, 1)
    // Recorded, with the drawing's word for it.
    expect(cleaned.openings).toHaveLength(1)
    expect(cleaned.openings[0]).toMatchObject({ kind: 'entrance', label: 'ENTRANCE' })
    expect(cleaned.openings[0]?.position.y).toBeCloseTo(394.6, 0)
    // Other walls untouched.
    expect(cleaned.walls.length).toBe(base.walls.length + 1)
  })

  it('widens a gap the detector already cut when the model names a wider one, and leaves a wider gap alone', async () => {
    const { detection, scale } = await parsed()
    const outline = candidateAt(detection, 107.7, 119.1, 842.5, 670.1)
    const base = applyVerdicts(detection, empty())
    // The main entrance the drawing erased spans x 407.2..451.2 on the bottom wall (1.44 m);
    // its centre is 321.7 units from the outline's start along the bottom edge.
    const fraction = 321.7 / 2571.6
    const wider = cutOpenings(base, [{ candidateId: outline, alongFraction: fraction, widthMetres: 3, kind: 'double-door' }], detection.candidates, scale)
    const xs = wider.walls
      .flatMap((wall) => wall.points)
      .filter((p) => Math.abs(p.y - 119.1) < 0.5 && p.x > 380 && p.x < 480)
      .map((p) => p.x)
      .sort((a, b) => a - b)
    expect(((xs[xs.length - 1] ?? 0) - (xs[0] ?? 0)) * scale).toBeCloseTo(3, 1)

    const narrower = cutOpenings(base, [{ candidateId: outline, alongFraction: fraction, widthMetres: 0.8, kind: 'door' }], detection.candidates, scale)
    expect(narrower.walls).toEqual(base.walls)
    expect(narrower.openings).toHaveLength(1)
  })
})

describe('standardize', () => {
  const scale = 0.05 // metres per unit: 20 units = 1 m
  const walls = (list: WallOutline[]): CleanedWalls => ({ walls: list, sources: list.map((_, i) => [i]), openings: [] })

  it('snaps a slightly skewed room square without moving any vertex more than the budget', () => {
    // A 10 x 6 m room drawn 0.4° off square: 200 x 120 units.
    const skew = Math.tan((0.4 * Math.PI) / 180)
    const room: WallOutline = {
      points: [
        { x: 0, y: 0 },
        { x: 200, y: 200 * skew },
        { x: 200 - 120 * skew, y: 120 + 200 * skew },
        { x: -120 * skew, y: 120 },
      ],
      closed: true,
    }
    const out = standardize(walls([room]), scale)
    expect(maxVertexDrift([room], out.walls) * scale).toBeLessThanOrEqual(MAX_MOVE_M)
    for (const wall of out.walls) {
      for (const s of segmentsOf(wall)) {
        const angle = Math.abs(Math.atan2(s.b.y - s.a.y, s.b.x - s.a.x)) % (Math.PI / 2)
        expect(Math.min(angle, Math.PI / 2 - angle)).toBeLessThan(1e-6)
      }
    }
    expect(out.walls).toHaveLength(1)
    expect(out.walls[0]?.closed).toBe(true)
  })

  it('leaves a wall it cannot square within the budget as drawn', () => {
    // 2° off over 24 m: squaring it would move the ends 40 cm.
    const skew = Math.tan((2 * Math.PI) / 180)
    const wall: WallOutline = { points: [{ x: 0, y: 0 }, { x: 480, y: 480 * skew }], closed: false }
    const out = standardize(walls([wall]), scale)
    expect(out.walls[0]?.points).toEqual(wall.points)
  })

  it('merges collinear pieces across a hairline gap, but never across an opening', () => {
    const left: WallOutline = { points: [{ x: 0, y: 0 }, { x: 100, y: 0 }], closed: false }
    const right: WallOutline = { points: [{ x: 104, y: 0 }, { x: 200, y: 0 }], closed: false } // 0.2 m gap
    const plain = standardize(walls([left, right]), scale)
    expect(plain.walls).toHaveLength(1)
    expect(plain.walls[0]?.points).toEqual([{ x: 0, y: 0 }, { x: 200, y: 0 }])

    const withDoor = standardize(
      { ...walls([left, right]), openings: [{ kind: 'gap', position: { x: 102, y: 0 }, direction: { x: 1, y: 0 }, widthUnits: 4 }] },
      scale,
    )
    expect(withDoor.walls).toHaveLength(2)
  })

  it('closes a corner that stops short and drops slivers', () => {
    const a: WallOutline = { points: [{ x: 0, y: 0 }, { x: 100, y: 0 }], closed: false }
    const b: WallOutline = { points: [{ x: 100, y: 2 }, { x: 100, y: 80 }], closed: false } // 0.1 m short of the corner
    const sliver: WallOutline = { points: [{ x: 50, y: 40 }, { x: 51, y: 40 }], closed: false } // 5 cm
    const out = standardize(walls([a, b, sliver]), scale)
    expect(out.walls).toHaveLength(1)
    expect(out.walls[0]?.points).toHaveLength(3)
    expect(maxVertexDrift([a, b], out.walls) * scale).toBeLessThanOrEqual(MAX_MOVE_M)
  })

  it('holds the budget on the real plan', async () => {
    const { detection, scale: planScale } = await parsed()
    const base = applyVerdicts(detection, empty())
    const out = standardize(base, planScale)
    expect(maxVertexDrift(base.walls, out.walls) * planScale).toBeLessThanOrEqual(MAX_MOVE_M)
    expect(out.walls.length).toBeGreaterThanOrEqual(8)
  })
})

describe('diffPlans', () => {
  it('reports what left and what arrived', async () => {
    const { detection, scale } = await parsed()
    const catering = candidateAt(detection, 646.5, 563.0, 839.5, 667.1)
    const partition = candidateAt(detection, 214.9, 119.1, 214.9, 670.1)
    const cleaned = cutOpenings(
      applyVerdicts(detection, empty({ verdicts: [{ id: catering, role: 'furniture', keep: false }] })),
      [{ candidateId: partition, alongFraction: 0.5, widthMetres: 1.8, kind: 'door' }],
      detection.candidates,
      scale,
    )
    const diff = diffPlans(detection.walls, cleaned)
    // The catering edge and the uncut partition left; two partition pieces arrived.
    expect(diff.removed).toHaveLength(2)
    expect(diff.added).toHaveLength(2)
    expect(diff.openings).toHaveLength(1)
  })
})
