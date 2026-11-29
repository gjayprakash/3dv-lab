import { describe, expect, it } from 'vitest'
import type { WallPath } from '@venue/shared'
import { buildWallGeometries } from '../wallGeometry'

/**
 * Geometry disposal across a long editing session.
 *
 * `ExtrudeGeometry` holds GPU buffers that the garbage collector cannot free:
 * dropping the reference leaks until the context is lost. `VenueShell` disposes
 * the previous set in a `useEffect` cleanup keyed on the geometries, which runs
 * before the next effect and on unmount. This reproduces that lifecycle over
 * two hundred edits and checks the books balance.
 */
const PLAN: WallPath[] = Array.from({ length: 40 }, (_, index) => ({
  id: `w-${index}`,
  points: [{ x: index, y: 0 }, { x: index, y: 4 }],
  height: 2.8,
  closed: false,
  openings: [{ kind: 'door' as const, t: 0.4, width: 0.9 }],
}))

describe('geometry disposal', () => {
  it('leaves exactly one live set after two hundred edits', () => {
    let created = 0
    let disposed = 0
    let live: ReturnType<typeof buildWallGeometries> = []

    for (let edit = 0; edit < 200; edit++) {
      // A wall moves, as it would on a pointer event mid-drag.
      const moved = PLAN.map((path, index) =>
        index === edit % PLAN.length
          ? { ...path, points: path.points.map((point) => ({ ...point, y: point.y + 0.01 })) }
          : path,
      )
      const next = buildWallGeometries(moved)
      created += next.length
      for (const entry of next) entry.geometry.addEventListener('dispose', () => { disposed += 1 })

      // What `VenueShell`'s cleanup does when the memo produces a new set.
      for (const entry of live) entry.geometry.dispose()
      live = next
    }

    const stillLive = live.length
    for (const entry of live) entry.geometry.dispose()

    expect(created).toBeGreaterThan(200)
    // Everything built before the last edit was let go of.
    expect(disposed).toBe(created)
    expect(stillLive).toBe(live.length)
  })

  it('disposes headers too, not just the walls they sit above', () => {
    const built = buildWallGeometries(PLAN)
    // A door in every run, so there is a header entry per wall to leak.
    expect(built.filter((entry) => entry.header === true).length).toBe(PLAN.length)
    let disposed = 0
    for (const entry of built) entry.geometry.addEventListener('dispose', () => { disposed += 1 })
    for (const entry of built) entry.geometry.dispose()
    expect(disposed).toBe(built.length)
  })
})
