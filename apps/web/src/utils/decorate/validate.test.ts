import { describe, expect, it } from 'vitest'
import type { BriefWall } from '@venue/shared'
import type { PlacedDecor } from '../../types/venue'
import { FIXTURE_CATALOGUE as DECOR } from './__fixtures__/catalogue'
import { catalogueEntries } from './brief'
import { buildRoomBrief } from './brief'
import { expandPlan } from './expand'
import { offlinePlan } from './presets'
import { placementFaults, validatePlacement } from './validate'
import type { WallPath } from '../../types'

const CATALOGUE = catalogueEntries(DECOR)

/** The 20 x 12 hall as the brief describes it: four segments, plan space. */
const WALLS: readonly BriefWall[] = [
  { id: 's#0', ax: -10, ay: -6, bx: 10, by: -6 },
  { id: 's#1', ax: 10, ay: -6, bx: 10, by: 6 },
  { id: 's#2', ax: 10, ay: 6, bx: -10, by: 6 },
  { id: 's#3', ax: -10, ay: 6, bx: -10, by: -6 },
]

function item(decorId: string, x: number, z: number, rotationY = 0, scale = 1, y = 0): PlacedDecor {
  return {
    id: `${decorId}@${x},${z}`,
    decorId,
    name: decorId,
    position: [x, y, z],
    rotationY,
    scale,
    visible: true,
    colors: { fabricColor: '#ffffff', frameColor: '#000000', accentColor: '#ff0000' },
    lightIntensity: 0,
  }
}

describe('validatePlacement', () => {
  it('keeps a chair standing in open floor', () => {
    expect(validatePlacement([item('folding-chair', 0, 0)], WALLS, CATALOGUE)).toHaveLength(1)
  })

  it('drops a chair whose footprint crosses a wall', () => {
    // The wall at plan y = 6 is world z = -6; a chair centred 0.1 m from it
    // with a 0.5 m depth straddles it.
    expect(validatePlacement([item('folding-chair', 0, -5.9)], WALLS, CATALOGUE)).toHaveLength(0)
  })

  it("keeps a chair a footprint's width clear of a wall", () => {
    expect(validatePlacement([item('folding-chair', 0, -5.5)], WALLS, CATALOGUE)).toHaveLength(1)
  })

  it('drops the later of two chairs on the same spot, keeping zone order', () => {
    const first = item('folding-chair', 1, 1)
    const second = { ...item('folding-chair', 1.1, 1), id: 'second' }
    const kept = validatePlacement([first, second], WALLS, CATALOGUE)
    expect(kept.map((entry) => entry.id)).toEqual([first.id])
  })

  it('respects rotation when testing overlap', () => {
    // A 0.45 x 0.5 chair with its 0.05 margin needs 0.55 m of centre spacing
    // side by side, but 0.575 m once one of them is turned so its depth lies
    // along x. At 0.56 m the pair clears unrotated and collides rotated.
    const a = item('folding-chair', 0, 0)
    const turned = { ...item('folding-chair', 0.56, 0, Math.PI / 2), id: 'turned' }
    expect(validatePlacement([a, turned], WALLS, CATALOGUE)).toHaveLength(1)
    const straight = { ...item('folding-chair', 0.56, 0, 0), id: 'straight' }
    expect(validatePlacement([a, straight], WALLS, CATALOGUE)).toHaveLength(2)
  })

  it('lets flooring share space with furniture, in both directions', () => {
    const runner = item('aisle-runner', 0, 0)
    const chair = item('folding-chair', 0, 0)
    expect(validatePlacement([runner, chair], WALLS, CATALOGUE)).toHaveLength(2)
    expect(validatePlacement([chair, runner], WALLS, CATALOGUE)).toHaveLength(2)
  })

  it('never blocks with a ceiling piece, and never drops one for overlap', () => {
    const chandelier = item('chandelier', 0, 0, 0, 1, 2.6)
    const table = item('dining-table', 0, 0)
    expect(validatePlacement([chandelier, table], WALLS, CATALOGUE)).toHaveLength(2)
  })

  it('drops anything, flooring included, that lies outside the plan', () => {
    expect(validatePlacement([item('carpet', 30, 0)], WALLS, CATALOGUE)).toHaveLength(0)
    expect(validatePlacement([item('chandelier', 0, 40)], WALLS, CATALOGUE)).toHaveLength(0)
  })

  it('scales the footprint with the item', () => {
    // A runner at scale 3 is 4.2 m wide; it is flooring so it never blocks —
    // use a chair instead, scaled up until it reaches the wall.
    const big = item('folding-chair', 0, -4.5, 0, 6)
    expect(validatePlacement([big], WALLS, CATALOGUE)).toHaveLength(0)
    const small = item('folding-chair', 0, -4.5, 0, 1)
    expect(validatePlacement([small], WALLS, CATALOGUE)).toHaveLength(1)
  })

  it('ignores items the catalogue does not know', () => {
    expect(validatePlacement([item('unicorn', 0, 0)], WALLS, CATALOGUE)).toHaveLength(0)
  })
})

describe('placementFaults', () => {
  it('names why each piece failed', () => {
    const faults = placementFaults(
      [item('folding-chair', 0, -5.9), item('folding-chair', 0, 0), item('folding-chair', 0.1, 0)],
      WALLS,
      CATALOGUE,
    )
    expect([...faults.values()]).toEqual(['inside-wall', 'overlaps-item'])
  })

  it('agrees with validatePlacement exactly — same pass, two answers', () => {
    const items = [item('folding-chair', 0, -5.9), item('folding-chair', 0, 0), item('folding-chair', 0.1, 0)]
    const kept = validatePlacement(items, WALLS, CATALOGUE)
    const faults = placementFaults(items, WALLS, CATALOGUE)
    expect(kept.length + faults.size).toBe(items.length)
    for (const survivor of kept) expect(faults.has(survivor.id)).toBe(false)
  })

  /**
   * The check the studio marks pieces with, run over the scene the studio
   * actually renders.
   *
   * This is the test that was missing. The first version of the studio warning
   * asked `discIsFree` instead — a placement question, with a walking-clearance
   * band baked in — and lit up 24 of 145 pieces the placer had deliberately set
   * against a wall.
   */
  it('finds nothing wrong with the scene the placer ships', () => {
    const ROOM = [
      { id: 'shell', height: 2.8, closed: true, thickness: 0.2, openings: [],
        points: [{ x: -10, y: -6 }, { x: 10, y: -6 }, { x: 10, y: 6 }, { x: -10, y: 6 }] },
    ] as unknown as WallPath[]
    const BOUNDS = { minX: -10, maxX: 10, minZ: -6, maxZ: 6, width: 20, depth: 12, height: 2.8, centerX: 0, centerZ: 0 }
    const PALETTE = [{ hex: '#f6f1e8', weight: 1 }]
    const room = buildRoomBrief(ROOM, BOUNDS, PALETTE, null, DECOR)

    for (const layout of ['ceremony', 'reception'] as const) {
      const rendered = validatePlacement(
        expandPlan(offlinePlan(layout, 'lavish', PALETTE), room, CATALOGUE),
        room.walls,
        CATALOGUE,
      )
      expect(rendered.length).toBeGreaterThan(100)
      expect([...placementFaults(rendered, room.walls, CATALOGUE)]).toEqual([])
    }
  })
})
