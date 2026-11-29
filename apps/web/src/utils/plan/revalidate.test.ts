import { describe, expect, it } from 'vitest'
import type { PlacedDecor, WallPath } from '@venue/shared'
import { revalidate } from './revalidate'
import { FIXTURE_CATALOGUE } from '../decorate/__fixtures__/catalogue'
import type { DecorCatalogueEntry } from '@venue/shared'

/** The catalogue as the brief sends it: slots reduced to their ids. */
const CATALOGUE: DecorCatalogueEntry[] = FIXTURE_CATALOGUE.map((entry) => ({
  ...entry,
  slots: entry.slots.map((slot) => slot.id),
  emitsLight: entry.emitsLight === true,
}))

/** A 16 x 10 m hall, open at the south-west so Walk mode has a way in. */
const HALL: WallPath[] = [
  { id: 'shell', points: [
    { x: -8, y: -5 }, { x: 8, y: -5 }, { x: 8, y: 5 }, { x: -8, y: 5 }, { x: -8, y: -5 },
  ], height: 2.8, closed: false },
]

/** The same hall with a partition straight down the middle. */
const PARTITIONED: WallPath[] = [
  ...HALL,
  { id: 'new', points: [{ x: 0, y: -5 }, { x: 0, y: 5 }], height: 2.8, closed: false },
]

const TABLE = CATALOGUE.find((entry) => entry.id === 'round-table')

function placed(id: string, x: number, z: number): PlacedDecor {
  return {
    id, decorId: 'round-table', name: 'Round Table 1',
    position: [x, 0, z], rotationY: 0, scale: 1, visible: true,
    colors: { fabricColor: '#fff', frameColor: '#fff', accentColor: '#fff' },
    lightIntensity: 0,
  } as unknown as PlacedDecor
}

describe('revalidate', () => {
  it('says nothing is wrong when nothing changed', () => {
    const result = revalidate({
      before: HALL, after: HALL,
      decor: [placed('a', -4, 0), placed('b', 4, 0)],
      catalogue: CATALOGUE,
    })
    expect(result.conflicts).toHaveLength(0)
    expect(result.roomsAfter).toBe(result.roomsBefore)
    expect(result.spawnChanged).toBe(false)
  })

  it('finds the table a new wall was drawn through, and offers it somewhere to go', () => {
    expect(TABLE).toBeTruthy()
    const trapped = placed('trapped', 0, 0) // dead on the new partition
    const result = revalidate({
      before: HALL, after: PARTITIONED,
      decor: [trapped, placed('safe', -5, 0)],
      catalogue: CATALOGUE,
    })

    const ids = result.conflicts.map((conflict) => conflict.decorId)
    expect(ids).toContain('trapped')
    expect(ids).not.toContain('safe')

    const conflict = result.conflicts.find((entry) => entry.decorId === 'trapped')
    expect(conflict?.name).toBe('Round Table 1')
    expect(conflict?.suggestion).toBeTruthy()
    // Somewhere else, and clear of the wall it was standing in.
    expect(Math.abs(conflict?.suggestion?.[0] ?? 0)).toBeGreaterThan(0.5)
  })

  it('counts the rooms either side of the change', () => {
    const result = revalidate({
      before: HALL, after: PARTITIONED, decor: [], catalogue: CATALOGUE,
    })
    // One hall becomes two.
    expect(result.roomsBefore).toBe(1)
    expect(result.roomsAfter).toBeGreaterThan(1)
  })

  it('reports the spawn moving when the entrance does', () => {
    const withEntrance: WallPath[] = [
      { ...(HALL[0] as WallPath), openings: [{ kind: 'entrance', t: 1, width: 1.2 }] },
    ]
    const moved: WallPath[] = [
      { ...(HALL[0] as WallPath), points: (HALL[0] as WallPath).points.map((p) => ({ x: p.x, y: p.y + 3 })) },
    ]
    const result = revalidate({
      before: withEntrance, after: moved, decor: [], catalogue: CATALOGUE,
    })
    expect(result.spawnChanged).toBe(true)
  })

  it('changes nothing it is given', () => {
    const decor = [placed('trapped', 0, 0)]
    const snapshot = JSON.stringify({ PARTITIONED, decor })
    revalidate({ before: HALL, after: PARTITIONED, decor, catalogue: CATALOGUE })
    expect(JSON.stringify({ PARTITIONED, decor })).toBe(snapshot)
  })

  it('ignores a hidden piece and one whose catalogue entry is gone', () => {
    const hidden = { ...placed('hidden', 0, 0), visible: false } as PlacedDecor
    const orphan = { ...placed('orphan', 0, 0), decorId: 'no-such-piece' } as PlacedDecor
    const result = revalidate({
      before: HALL, after: PARTITIONED, decor: [hidden, orphan], catalogue: CATALOGUE,
    })
    expect(result.conflicts).toHaveLength(0)
  })
})
