import { describe, expect, it } from 'vitest'
import type { PlacedDecor } from '@venue/shared'
import { useVenueStore } from '../store/useVenueStore'
import { fromDegrees, toDegrees } from './decorTransform'

/**
 * The toolbar's own rules, tested through the store it drives rather than by
 * rendering it — the point of putting every mutation behind a store action is
 * that both surfaces can be checked in one place.
 */
const piece = (over: Partial<PlacedDecor> = {}): PlacedDecor =>
  ({
    id: 'a', decorId: 'round-table', name: 'Table', position: [1, 0, 2], rotationY: 0, scale: 1,
    visible: true, colors: { fabricColor: '#fff', frameColor: '#fff', accentColor: '#fff' },
    lightIntensity: 0, ...over,
  }) as unknown as PlacedDecor

const seed = (item: PlacedDecor): void => {
  useVenueStore.setState({
    decor: [item], selectedDecorId: item.id,
    decorPast: [], decorFuture: [], canUndoEdit: false, canRedoEdit: false, editKey: null,
    draggingDecor: false, lastDecorateSnapshot: null,
  })
}

describe('typing an exact figure', () => {
  it('writes degrees back as radians', () => {
    seed(piece())
    useVenueStore.getState().updateDecor('a', { rotationY: fromDegrees(135) })
    expect(toDegrees(useVenueStore.getState().decor[0]?.rotationY ?? 0)).toBe(135)
  })

  it('survives being read and retyped many times', () => {
    seed(piece())
    for (let round = 0; round < 25; round++) {
      const shown = toDegrees(useVenueStore.getState().decor[0]?.rotationY ?? 0)
      useVenueStore.getState().updateDecor('a', { rotationY: fromDegrees(shown === 0 ? 33 : shown) })
    }
    expect(toDegrees(useVenueStore.getState().decor[0]?.rotationY ?? 0)).toBe(33)
  })
})

describe('the lock, from every path', () => {
  it('refuses the toolbar, the gizmo and a body drag alike', () => {
    seed(piece({ locked: true }))
    // All three surfaces call `updateDecor`; the rule lives under all of them.
    useVenueStore.getState().updateDecor('a', { position: [9, 0, 9] })
    useVenueStore.getState().updateDecor('a', { rotationY: 2 })
    useVenueStore.getState().updateDecor('a', { scale: 3 })
    const after = useVenueStore.getState().decor[0]
    expect(after?.position).toEqual([1, 0, 2])
    expect(after?.rotationY).toBe(0)
    expect(after?.scale).toBe(1)
  })

  it('still allows the actions that are not a transform', () => {
    seed(piece({ locked: true }))
    useVenueStore.getState().toggleDecorVisibility('a')
    expect(useVenueStore.getState().decor[0]?.visible).toBe(false)
    useVenueStore.getState().duplicateDecor('a')
    expect(useVenueStore.getState().decor).toHaveLength(2)
  })

  it('goes on and comes off through the same action, and can be undone', () => {
    seed(piece())
    useVenueStore.getState().updateDecor('a', { locked: true })
    expect(useVenueStore.getState().decor[0]?.locked).toBe(true)
    useVenueStore.getState().undoEdit()
    expect(useVenueStore.getState().decor[0]?.locked).toBeUndefined()
  })
})
