import { describe, expect, it } from 'vitest'
import type { DecorateDensity, DecorationPlan, Zone, ZoneType } from '@venue/shared'
import type { WallPath } from '../../types'
import type { PlanBounds } from '../wallGeometry'
import { FIXTURE_CATALOGUE as DECOR } from './__fixtures__/catalogue'
import { buildRoomBrief } from './brief'
import { critique } from './critique'
import { expandPlan, focalWallIdOf } from './expand'
import { presetPlan } from './presets'
import { validatePlacement } from './validate'

const PALETTE = [
  { hex: '#f6f1e8', weight: 0.4 }, { hex: '#7b1e3a', weight: 0.3 },
  { hex: '#c9a227', weight: 0.2 }, { hex: '#4a3b2a', weight: 0.1 },
]
const COLORS = { fabricColor: '#f6f1e8', frameColor: '#c9a227', accentColor: '#7b1e3a' } as const

/** A rectangular hall, optionally turned off the axes. */
function hall(width: number, depth: number, turn = 0): { paths: WallPath[]; bounds: PlanBounds } {
  const hw = width / 2
  const hd = depth / 2
  const spin = (x: number, y: number): { x: number; y: number } => ({
    x: x * Math.cos(turn) - y * Math.sin(turn),
    y: x * Math.sin(turn) + y * Math.cos(turn),
  })
  const points = [spin(-hw, -hd), spin(hw, -hd), spin(hw, hd), spin(-hw, hd)]
  const xs = points.map((point) => point.x)
  const ys = points.map((point) => point.y)
  const minX = Math.min(...xs)
  const maxX = Math.max(...xs)
  const minY = Math.min(...ys)
  const maxY = Math.max(...ys)
  return {
    paths: [{ id: 'shell', height: 3, closed: true, points }],
    bounds: {
      minX, maxX, minZ: -maxY, maxZ: -minY, width: maxX - minX, depth: maxY - minY,
      height: 3, centerX: (minX + maxX) / 2, centerZ: -(minY + maxY) / 2,
    },
  }
}

const zoneOf = (type: ZoneType, decorId: string, extra: Partial<Zone> = {}): Zone =>
  ({ type, decorId, colors: { ...COLORS }, ...extra }) as Zone

function dressed(
  made: { paths: WallPath[]; bounds: PlanBounds },
  density: DecorateDensity = 'balanced',
): { plan: DecorationPlan; brief: ReturnType<typeof buildRoomBrief>; items: ReturnType<typeof expandPlan>; drops: string[] } {
  const first = buildRoomBrief(made.paths, made.bounds, PALETTE, null, DECOR)
  const plan = presetPlan('full-celebration', density, PALETTE, first.rooms)
  const brief = buildRoomBrief(made.paths, made.bounds, PALETTE, null, DECOR, { base: plan })
  const drops: string[] = []
  const items = validatePlacement(
    expandPlan(plan, brief, brief.catalogue, {
      wallHeight: 3, density,
      onZoneDropped: (zone, room, reason) => drops.push(`${zone.type}@${room}: ${reason}`),
    }),
    brief.walls, brief.catalogue,
  )
  return { plan, brief, items, drops }
}

describe('the quality gate', () => {
  it('passes a large clean hall at every density', () => {
    // The threshold the suite holds: below this something in the room is
    // wrong, and every earlier failure in this feature scored below it.
    for (const density of ['minimal', 'balanced', 'lavish'] as DecorateDensity[]) {
      const made = hall(30, 20)
      const { plan, brief, items } = dressed(made, density)
      const result = critique(plan, brief, items, { seated: true, wallHeight: 3 })
      const errors = result.findings.filter((finding) => finding.severity === 'error')
      expect(errors, `${density}: ${errors.map((e) => e.detail).join('; ')}`).toEqual([])
      expect(result.score, density).toBeGreaterThanOrEqual(90)
    }
  })

  it('catches a venue with nothing in it', () => {
    const made = hall(30, 20)
    const { plan, brief } = dressed(made)
    const result = critique(plan, brief, [], { seated: true })
    expect(result.findings.some((finding) => finding.check === 'room-dressed')).toBe(true)
    expect(result.findings.some((finding) => finding.check === 'seating')).toBe(true)
    expect(result.score).toBeLessThan(80)
  })

  it('catches pieces that meet a wall, and ones that float', () => {
    const made = hall(30, 20)
    const { plan, brief, items } = dressed(made)
    const first = items[0]
    expect(first).toBeTruthy()
    if (!first) return
    // Shoved far outside the building, and hoisted off the floor.
    const broken = [...items, { ...first, position: [999, 4, 999] as [number, number, number] }]
    const result = critique(plan, brief, broken, { wallHeight: 3 })
    expect(result.findings.some((finding) => finding.check === 'overlap')).toBe(true)
    expect(result.findings.some((finding) => finding.check === 'floating')).toBe(true)
  })

  it('reports coverage and variety per room', () => {
    const made = hall(30, 20)
    const { plan, brief, items } = dressed(made)
    const result = critique(plan, brief, items, { seated: true })
    const main = result.perRoom.find((room) => room.id === 'main')
    expect(main).toBeTruthy()
    expect(main?.pieces ?? 0).toBeGreaterThan(20)
    expect(main?.distinctIds ?? 0).toBeGreaterThanOrEqual(6)
    expect(main?.coverage ?? 0).toBeGreaterThan(0.7)
  })
})

describe('composition', () => {
  it('drops a zone the room cannot hold, and says why', () => {
    // A 4 x 4 m room: too small for a stage, a ceremony or a dance floor.
    const { drops } = dressed(hall(4.5, 4.5))
    expect(drops.join(' ')).toMatch(/stage@main/)
    expect(drops.join(' ')).toMatch(/needs \d+ m² of floor|needs \d m of wall/)
  })

  it('keeps the zones a room can hold', () => {
    const { drops } = dressed(hall(30, 20))
    // A big clean hall refuses nothing but the zones that need a doorway.
    for (const drop of drops) expect(drop).toMatch(/needs a way in/)
  })

  it('turns every piece onto a wall direction, in a room at 37 degrees', () => {
    const turn = (37 * Math.PI) / 180
    const { plan, brief, items } = dressed(hall(30, 20, turn))
    const result = critique(plan, brief, items, { seated: true, wallHeight: 3 })
    expect(result.findings.some((finding) => finding.check === 'alignment')).toBe(false)
    // And the yaws really are on the room's grammar, not the world's.
    const quarter = Math.PI / 2
    const off = items.filter((item) => {
      const rest = (((item.rotationY - turn) % quarter) + quarter) % quarter
      return Math.min(rest, quarter - rest) > 0.15
    })
    expect(off.length / items.length).toBeLessThan(0.3)
  })

  it('flanks the head of the room in pairs', () => {
    const made = hall(30, 20)
    const first = buildRoomBrief(made.paths, made.bounds, PALETTE, null, DECOR)
    const plan: DecorationPlan = {
      styleName: 'x', rationale: 'y', focalWall: 'auto',
      surfaces: { floor: '#f6f1e8', ceiling: '#f6f1e8', walls: '#f6f1e8', focalWall: '#c9a227', textureFocalWall: false },
      zones: [zoneOf('stage', 'stage-riser'), zoneOf('accent', 'candelabra', { anchor: 'beside-focal' })],
    }
    void first
    const brief = buildRoomBrief(made.paths, made.bounds, PALETTE, null, DECOR, { base: plan })
    const items = expandPlan(plan, brief, brief.catalogue, { wallHeight: 3 })
    const flanking = items.filter((item) => item.decorId === 'candelabra')
    expect(flanking).toHaveLength(2)
    // Mirrored about the head of the room: their midpoint is on its centre
    // line, and they stand the same distance out on either side.
    const [left, right] = flanking
    if (!left || !right) return
    const wall = brief.walls.find((entry) => entry.id === focalWallIdOf(plan, brief))
    expect(wall).toBeTruthy()
    if (!wall) return
    const midX = (wall.ax + wall.bx) / 2
    const midY = (wall.ay + wall.by) / 2
    const span = Math.hypot(wall.bx - wall.ax, wall.by - wall.ay)
    const ux = (wall.bx - wall.ax) / span
    const uy = (wall.by - wall.ay) / span
    // Distance along the wall from its middle: equal and opposite.
    const across = (item: typeof left): number =>
      (item.position[0] - midX) * ux + (-(item.position[2] as number) - midY) * uy
    expect(across(left) + across(right)).toBeCloseTo(0, 6)
    expect(Math.abs(across(left))).toBeGreaterThan(0.5)
  })

  it('varies a long run, and does so the same way every time', () => {
    const made = hall(30, 20)
    const once = dressed(made).items.map((item) => item.decorId)
    const twice = dressed(made).items.map((item) => item.decorId)
    expect(once).toEqual(twice)
    // The perimeter is not one piece repeated.
    const { brief } = dressed(made)
    const drapery = new Set(
      once.filter((id) => brief.catalogue.find((entry) => entry.id === id)?.category === 'drapery'),
    )
    expect(drapery.size).toBeGreaterThan(1)
  })
})
