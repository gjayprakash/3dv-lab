import { describe, expect, it } from 'vitest'
import type { WallPath } from '@venue/shared'
import { buildPlanGeometry } from '../tour/geometry'
import { planHashOf } from '../tour/semantics'
import { planBounds } from '../wallGeometry'

/**
 * Whether editing a wall invalidates the cached venue analysis.
 *
 * `venueAnalysisHash` on the project is `planHashOf`, and the answer it guards
 * describes rooms. If a wall can move without the hash moving, an edited venue
 * is dressed from a reading of the venue it used to be.
 */
const hashOf = (paths: readonly WallPath[]): string =>
  planHashOf(buildPlanGeometry(paths, planBounds(paths)))

const HALL: WallPath[] = [
  { id: 'shell', points: [
    { x: -8, y: -5 }, { x: 8, y: -5 }, { x: 8, y: 5 }, { x: -8, y: 5 }, { x: -8, y: -5 },
  ], height: 2.8, closed: false },
]

describe('editing the plan invalidates the cached analysis', () => {
  it('changes the hash when a wall splits the room in two', () => {
    const split: WallPath[] = [
      ...HALL,
      { id: 'new', points: [{ x: 0, y: -5 }, { x: 0, y: 5 }], height: 2.8, closed: false },
    ]
    expect(hashOf(split)).not.toBe(hashOf(HALL))
  })

  it('changes the hash when a wall moves far enough to resize the room', () => {
    const shrunk: WallPath[] = [
      { ...(HALL[0] as WallPath), points: [
        { x: -8, y: -5 }, { x: 4, y: -5 }, { x: 4, y: 5 }, { x: -8, y: 5 }, { x: -8, y: -5 },
      ] },
    ]
    expect(hashOf(shrunk)).not.toBe(hashOf(HALL))
  })

  it('changes the hash even for a two-centimetre nudge', () => {
    // `planHashOf` rounds room centres to a decimetre and areas to a square
    // metre, so it looked as though a small nudge might slip past it. It does
    // not: the hash is taken over the *rasterised* rooms, and moving a wall by
    // two centimetres moves cells across the raster's boundary, which moves
    // the centre and the area. Worth having a test on, because the failure it
    // would guard against is silent — a venue dressed from a reading of the
    // room it used to be.
    const nudged: WallPath[] = [
      { ...(HALL[0] as WallPath), points: [
        { x: -8, y: -5 }, { x: 8.02, y: -5 }, { x: 8.02, y: 5 }, { x: -8, y: 5 }, { x: -8, y: -5 },
      ] },
    ]
    expect(hashOf(nudged)).not.toBe(hashOf(HALL))
  })
})
