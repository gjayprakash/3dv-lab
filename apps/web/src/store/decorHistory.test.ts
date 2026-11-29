import { beforeEach, describe, expect, it } from 'vitest'
import type { PlacedDecor } from '@venue/shared'
import { useVenueStore } from './useVenueStore'

const piece = (id: string, x: number, locked?: boolean): PlacedDecor =>
  ({
    id, decorId: 'round-table', name: id, position: [x, 0, 0], rotationY: 0, scale: 1,
    visible: true, colors: { fabricColor: '#fff', frameColor: '#fff', accentColor: '#fff' },
    lightIntensity: 0, ...(locked === undefined ? {} : { locked }),
  }) as unknown as PlacedDecor

const seed = (...items: PlacedDecor[]): void => {
  useVenueStore.setState({
    decor: items, selectedDecorId: null,
    decorPast: [], decorFuture: [], canUndoEdit: false, canRedoEdit: false, editKey: null,
    lastDecorateSnapshot: null,
  })
}

beforeEach(() => seed(piece('a', 0), piece('b', 5)))

describe('taking back a hand edit', () => {
  it('starts with nothing to undo', () => {
    expect(useVenueStore.getState().canUndoEdit).toBe(false)
  })

  it('takes back a move and puts it back', () => {
    useVenueStore.getState().updateDecor('a', { position: [3, 0, 0] })
    expect(useVenueStore.getState().decor[0]?.position[0]).toBe(3)

    useVenueStore.getState().undoEdit()
    expect(useVenueStore.getState().decor[0]?.position[0]).toBe(0)
    expect(useVenueStore.getState().canRedoEdit).toBe(true)

    useVenueStore.getState().redoEdit()
    expect(useVenueStore.getState().decor[0]?.position[0]).toBe(3)
  })

  it('folds a whole drag into one entry', () => {
    for (let step = 1; step <= 40; step++) {
      useVenueStore.getState().updateDecor('a', { position: [step * 0.05, 0, 0] })
    }
    expect(useVenueStore.getState().decorPast).toHaveLength(1)
    useVenueStore.getState().undoEdit()
    expect(useVenueStore.getState().decor[0]?.position[0]).toBe(0)
  })

  it('starts a new entry once the drag is let go', () => {
    useVenueStore.getState().updateDecor('a', { position: [1, 0, 0] })
    useVenueStore.getState().commitDecorEdit()
    useVenueStore.getState().updateDecor('a', { position: [2, 0, 0] })
    expect(useVenueStore.getState().decorPast).toHaveLength(2)
  })

  it('covers every kind of hand edit', () => {
    const store = useVenueStore.getState()
    store.removeDecor('b')
    expect(useVenueStore.getState().decor).toHaveLength(1)
    useVenueStore.getState().undoEdit()
    expect(useVenueStore.getState().decor).toHaveLength(2)

    useVenueStore.getState().toggleDecorVisibility('a')
    expect(useVenueStore.getState().decor[0]?.visible).toBe(false)
    useVenueStore.getState().undoEdit()
    expect(useVenueStore.getState().decor[0]?.visible).toBe(true)

    useVenueStore.getState().setDecorColor('a', 'fabricColor', '#ff0000')
    expect(useVenueStore.getState().decor[0]?.colors.fabricColor).toBe('#ff0000')
    useVenueStore.getState().undoEdit()
    expect(useVenueStore.getState().decor[0]?.colors.fabricColor).toBe('#fff')

    useVenueStore.getState().duplicateDecor('a')
    expect(useVenueStore.getState().decor).toHaveLength(3)
    useVenueStore.getState().undoEdit()
    expect(useVenueStore.getState().decor).toHaveLength(2)
  })

  it('forgets the future once a new edit is made', () => {
    useVenueStore.getState().updateDecor('a', { position: [1, 0, 0] })
    useVenueStore.getState().undoEdit()
    expect(useVenueStore.getState().canRedoEdit).toBe(true)
    useVenueStore.getState().commitDecorEdit()
    useVenueStore.getState().updateDecor('b', { position: [9, 0, 0] })
    expect(useVenueStore.getState().canRedoEdit).toBe(false)
  })

  it('drops the selection when undo removes what was selected', () => {
    useVenueStore.getState().duplicateDecor('a')
    const copy = useVenueStore.getState().selectedDecorId
    expect(copy).toBeTruthy()
    useVenueStore.getState().undoEdit()
    expect(useVenueStore.getState().selectedDecorId).toBeNull()
  })
})

describe('a locked item', () => {
  beforeEach(() => seed(piece('a', 0, true)))

  it('refuses every transform', () => {
    const store = useVenueStore.getState()
    store.updateDecor('a', { position: [4, 0, 0] })
    store.updateDecor('a', { rotationY: 1 })
    store.updateDecor('a', { scale: 2 })
    const after = useVenueStore.getState().decor[0]
    expect(after?.position[0]).toBe(0)
    expect(after?.rotationY).toBe(0)
    expect(after?.scale).toBe(1)
    // And files nothing, so undo is not full of edits that never happened.
    expect(useVenueStore.getState().decorPast).toHaveLength(0)
  })

  it('can still be recoloured, hidden and unlocked', () => {
    useVenueStore.getState().setDecorColor('a', 'fabricColor', '#0f0')
    expect(useVenueStore.getState().decor[0]?.colors.fabricColor).toBe('#0f0')

    useVenueStore.getState().updateDecor('a', { locked: false })
    useVenueStore.getState().updateDecor('a', { position: [4, 0, 0] })
    expect(useVenueStore.getState().decor[0]?.position[0]).toBe(4)
  })
})

describe('a decorate pass on the same stack', () => {
  it('is one entry however many times "Try another" is pressed', () => {
    const surfaces = { colors: {}, textured: [] as string[] }
    useVenueStore.getState().applyPlan([piece('x', 1)], surfaces, 'replace')
    useVenueStore.getState().applyPlan([piece('y', 2)], surfaces, 'replace')
    useVenueStore.getState().applyPlan([piece('z', 3)], surfaces, 'replace')

    // One entry, so going back lands on the arrangement the person made rather
    // than on the machine's previous attempt — the promise `lastDecorateSnapshot`
    // was written to keep.
    expect(useVenueStore.getState().decorPast).toHaveLength(1)
    useVenueStore.getState().undoEdit()
    expect(useVenueStore.getState().decor.map((d) => d.id)).toEqual(['a', 'b'])
  })

  it('separates a decorate pass from the hand edits either side of it', () => {
    useVenueStore.getState().updateDecor('a', { position: [1, 0, 0] })
    useVenueStore.getState().applyPlan([piece('x', 1)], { colors: {}, textured: [] }, 'replace')
    expect(useVenueStore.getState().decorPast).toHaveLength(2)

    useVenueStore.getState().undoEdit()
    expect(useVenueStore.getState().decor.map((d) => d.id)).toEqual(['a', 'b'])
    useVenueStore.getState().undoEdit()
    expect(useVenueStore.getState().decor[0]?.position[0]).toBe(0)
  })
})
