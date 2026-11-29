import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import type { WallPath } from '../types'
import { parseFloorPlanPdf } from './pdfParser'

// pdf.js runs on its legacy build in Node, needs no worker file there, and is
// pointed at its bundled standard fonts so reading the text layer stays quiet.
vi.mock('./pdfWorker', () => ({}))
vi.mock('pdfjs-dist', async () => {
  const legacy = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const standardFontDataUrl = fileURLToPath(new URL('../../../../node_modules/pdfjs-dist/standard_fonts/', import.meta.url))
  return {
    ...legacy,
    getDocument: (params: Parameters<typeof legacy.getDocument>[0]) =>
      legacy.getDocument({ ...(params as object), standardFontDataUrl } as Parameters<typeof legacy.getDocument>[0]),
  }
})

const read = (relative: string): Uint8Array => new Uint8Array(readFileSync(fileURLToPath(new URL(relative, import.meta.url))))

interface Segment {
  readonly ax: number
  readonly ay: number
  readonly bx: number
  readonly by: number
}

function segmentsOf(paths: readonly WallPath[]): Segment[] {
  const out: Segment[] = []
  for (const path of paths) {
    const count = path.points.length
    const limit = path.closed ? count : count - 1
    for (let i = 0; i < limit; i++) {
      const a = path.points[i]
      const b = path.points[(i + 1) % count]
      if (a && b) out.push({ ax: a.x, ay: a.y, bx: b.x, by: b.y })
    }
  }
  return out
}

/** Whether a horizontal segment at `y` (within 0.1 m) spans across `x`. */
const coversX = (s: Segment, x: number, y: number): boolean =>
  Math.abs(s.ay - y) <= 0.1 && Math.abs(s.by - y) <= 0.1 && Math.min(s.ax, s.bx) <= x && Math.max(s.ax, s.bx) >= x

/** Whether a vertical segment at `x` (within 0.1 m) spans across `y`. */
const coversY = (s: Segment, x: number, y: number): boolean =>
  Math.abs(s.ax - x) <= 0.1 && Math.abs(s.bx - x) <= 0.1 && Math.min(s.ay, s.by) <= y && Math.max(s.ay, s.by) >= y

describe('parseFloorPlanPdf — a dimensioned concept plan', () => {
  it('extrudes the walls at the drawing’s own scale, with its two entrances open', async () => {
    const result = await parseFloorPlanPdf(read('./__fixtures__/wedding-venue-plan.pdf'))
    expect(result.scaleSource).toBe('dimensions')
    expect(result.size.width).toBeCloseTo(24, 0)
    expect(result.size.depth).toBeCloseTo(18, 0)
    expect(result.openings).toBe(2)

    // Walls, partitions and room edges; not the stage, tables, legend or dimensions.
    expect(result.paths.length).toBeGreaterThanOrEqual(10)
    expect(result.paths.length).toBeLessThanOrEqual(16)
    const points = result.paths.flatMap((path) => path.points)
    for (const p of points) {
      expect(Math.abs(p.x)).toBeLessThanOrEqual(12.2)
      expect(Math.abs(p.y)).toBeLessThanOrEqual(9.2)
      // The stage floats in the hall, 8 x 4 m in front of the top wall.
      expect(p.x > -5.3 && p.x < 2.3 && p.y > 4.6 && p.y < 8.2).toBe(false)
    }

    // The bottom wall is open at the main entrance and closed either side of it.
    const segments = segmentsOf(result.paths)
    expect(segments.some((s) => coversX(s, -1.5, -9))).toBe(false)
    expect(segments.some((s) => coversX(s, -6, -9))).toBe(true)
    expect(segments.some((s) => coversX(s, 5, -9))).toBe(true)
  })
})

describe('parseFloorPlanPdf — a banquet hall with a measurement strip', () => {
  it('reads only the hall, its foyer and what stands in it: no dimensions, no leader, no off-page legend', async () => {
    const result = await parseFloorPlanPdf(read('./__fixtures__/banquet-hall-plan.pdf'), { detailed: true })
    // 36 x 24 m hall from the "OVERALL HALL WIDTH / DEPTH" dimensions, plus a 3 m foyer above it.
    expect(result.scaleSource).toBe('dimensions')
    expect(result.size.width).toBeCloseTo(36, 1)
    expect(result.size.depth).toBeCloseTo(27, 1)

    // Nothing beyond the hall and foyer: not the 24 m dimension on the left,
    // not the 36 m and 10 m dimensions under it, not the leader to the legend.
    for (const p of result.paths.flatMap((path) => path.points)) {
      expect(Math.abs(p.x)).toBeLessThanOrEqual(18.1)
      expect(p.y).toBeGreaterThanOrEqual(-13.6)
      expect(p.y).toBeLessThanOrEqual(13.6)
    }

    // The main entrance is a 1.8 m gap in the wall between hall and foyer, closed either side.
    expect(result.openings).toBe(1)
    const segments = segmentsOf(result.paths)
    expect(segments.some((s) => coversX(s, 0, -10.5))).toBe(false)
    expect(segments.some((s) => coversX(s, -8, -10.5))).toBe(true)
    expect(segments.some((s) => coversX(s, 8, -10.5))).toBe(true)

    const candidates = result.detection?.candidates ?? []
    expect(candidates.filter((c) => c.rejectReason === 'dimension').length).toBeGreaterThanOrEqual(40)
    expect(candidates.filter((c) => c.rejectReason === 'off-page')).toHaveLength(3)
    // The hall, the foyer, and the stage — which only the drafter can tell from a store room.
    expect(candidates.filter((c) => c.kept)).toHaveLength(3)
  })
})

describe('parseFloorPlanPdf — detailed', () => {
  it('returns every candidate with a verdict, and no page image outside a browser', async () => {
    const result = await parseFloorPlanPdf(read('./__fixtures__/wedding-venue-plan.pdf'), { detailed: true })
    expect(result.detection).toBeDefined()
    const candidates = result.detection?.candidates ?? []
    expect(candidates.length).toBeGreaterThan(250)
    // The outline, three partitions and five room edges; the sixth room repeats a line.
    expect(candidates.filter((c) => c.kept).length).toBe(9)
    expect(candidates.filter((c) => c.rejectReason === 'curved').length).toBeGreaterThan(50)
    expect(result.detection?.wallSources).toHaveLength(result.detection?.walls.length ?? -1)
    expect(result.pageImage).toBeUndefined()
    // The same walls as an undetailed parse.
    const plain = await parseFloorPlanPdf(read('./__fixtures__/wedding-venue-plan.pdf'))
    expect(result.paths).toEqual(plain.paths)
  })
})

describe('parseFloorPlanPdf — the bundled sample', () => {
  it('still reads the outline and partitions, fitted to 20 m, and keeps the doorway drawn into one', async () => {
    const result = await parseFloorPlanPdf(read('../../public/sample-floor-plan.pdf'))
    expect(result.scaleSource).toBe('fit')
    expect(Math.max(result.size.width, result.size.depth)).toBeCloseTo(20, 5)
    expect(result.paths.length).toBeGreaterThanOrEqual(5)
    // This drawing leaves the gap in the wall itself and draws the swing over
    // it, so there is nothing to cut; the gap must survive and the swing must
    // not become a wall.
    expect(result.openings).toBe(0)
    const segments = segmentsOf(result.paths)
    const x = (300 - 306) * (20 / 492)
    expect(segments.some((s) => coversY(s, x, -3.0))).toBe(false)
    expect(segments.some((s) => coversY(s, x, -1.0))).toBe(true)
    expect(segments.some((s) => coversY(s, x, -5.0))).toBe(true)
    expect(result.paths.every((path) => path.points.length <= 5)).toBe(true)
  })
})
