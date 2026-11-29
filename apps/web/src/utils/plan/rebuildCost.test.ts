import { describe, it } from 'vitest'
import type { WallPath } from '@venue/shared'
import { buildWallGeometries } from '../wallGeometry'

/**
 * How long a full wall rebuild takes, which is what a pointer move costs while
 * a wall is being dragged.
 *
 * Not an assertion — machines differ and a threshold here would fail on
 * somebody's laptop for no reason. It prints, so the number in the commit
 * message is one that was measured rather than guessed.
 */
function plan(runs: number, withDoors: boolean): WallPath[] {
  const paths: WallPath[] = []
  for (let index = 0; index < runs; index++) {
    const x = (index % 12) * 4
    const y = Math.floor(index / 12) * 4
    paths.push({
      id: `w-${index}`,
      points: [{ x, y }, { x: x + 3.6, y }, { x: x + 3.6, y: y + 3.6 }],
      height: 2.8,
      closed: false,
      ...(withDoors ? { openings: [{ kind: 'door' as const, t: 0.3, width: 0.9 }] } : {}),
    })
  }
  return paths
}

function timeOf(paths: readonly WallPath[], runs = 12): number {
  // One warm pass so the first-call cost is not the measurement.
  for (const entry of buildWallGeometries(paths)) entry.geometry.dispose()
  const started = performance.now()
  for (let run = 0; run < runs; run++) {
    for (const entry of buildWallGeometries(paths)) entry.geometry.dispose()
  }
  return (performance.now() - started) / runs
}

describe('the cost of rebuilding every wall', () => {
  it('prints the frame cost at several plan sizes', () => {
    console.log('\n  wall runs   plain      with a door in each')
    for (const runs of [20, 60, 120, 240]) {
      const plain = timeOf(plan(runs, false))
      const doors = timeOf(plan(runs, true))
      console.log(`  ${String(runs).padStart(9)}   ${plain.toFixed(2).padStart(6)} ms   ${doors.toFixed(2).padStart(6)} ms`)
    }
  })
})
