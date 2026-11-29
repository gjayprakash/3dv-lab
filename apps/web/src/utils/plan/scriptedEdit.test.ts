import { describe, it } from 'vitest'
import type { PlacedDecor, WallPath } from '@venue/shared'
import { buildRoomBrief } from '../decorate/brief'
import { expandPlan } from '../decorate/expand'
import { presetPlan } from '../decorate/presets'
import { FIXTURE_CATALOGUE } from '../decorate/__fixtures__/catalogue'
import { planBounds } from '../wallGeometry'
import { revalidate } from './revalidate'

/**
 * Dresses a hall, draws a wall straight through the middle of it, and prints
 * what `revalidate` makes of the result.
 *
 * Not an assertion so much as the thing the editor will be built on: before
 * any UI exists, this is how you see that a wall through a dressed room is
 * noticed rather than silently swallowing the furniture.
 */

const HALL: WallPath[] = [
  { id: 'shell', points: [
    { x: -10, y: -6 }, { x: 10, y: -6 }, { x: 10, y: 6 }, { x: -10, y: 6 }, { x: -10, y: -6 },
  ], height: 2.8, closed: false },
]

const PARTITION: WallPath = {
  id: 'drawn-by-hand',
  points: [{ x: 0, y: -6 }, { x: 0, y: 6 }],
  height: 2.8,
  closed: false,
}

describe('scripted edit', () => {
  it('prints the revalidation report for a wall drawn through a dressed hall', () => {
    const bounds = planBounds(HALL)
    if (!bounds) throw new Error('no bounds')
    const brief = buildRoomBrief(
      HALL,
      { ...bounds, height: 2.8, centerX: bounds.centerX, centerZ: bounds.centerZ },
      [{ hex: '#f6f1e8', weight: 0.5 }, { hex: '#c9a227', weight: 0.5 }],
      null,
      FIXTURE_CATALOGUE,
      { layout: 'reception' },
    )
    const dressing = presetPlan('grand-reception', 'balanced', [
      { hex: '#f6f1e8', weight: 0.5 }, { hex: '#c9a227', weight: 0.5 },
    ], brief.rooms)
    const decor = expandPlan(dressing, brief, brief.catalogue, { density: 'balanced' }) as PlacedDecor[]

    const after = [...HALL, PARTITION]
    const result = revalidate({ before: HALL, after, decor, catalogue: brief.catalogue })

    const byReason = new Map<string, number>()
    for (const conflict of result.conflicts) {
      byReason.set(conflict.reason, (byReason.get(conflict.reason) ?? 0) + 1)
    }
    const offered = result.conflicts.filter((conflict) => conflict.suggestion !== null).length

    console.log(`\n--- a wall drawn from (0,-6) to (0,6) through a dressed 20 x 12 m hall`)
    console.log(`decor placed          ${decor.length}`)
    console.log(`rooms before / after  ${result.roomsBefore} -> ${result.roomsAfter}`)
    console.log(`spawn moved           ${result.spawnChanged}`)
    console.log(`conflicts             ${result.conflicts.length}  ${JSON.stringify([...byReason])}`)
    console.log(`with a suggestion     ${offered} of ${result.conflicts.length}`)
    for (const conflict of result.conflicts.slice(0, 6)) {
      const at = conflict.position.map((n) => n.toFixed(1)).join(', ')
      const to = conflict.suggestion ? conflict.suggestion.map((n) => n.toFixed(1)).join(', ') : 'nowhere free'
      console.log(`  ${conflict.name.padEnd(22)} ${conflict.reason.padEnd(14)} at (${at})  ->  (${to})`)
    }
  })
})
