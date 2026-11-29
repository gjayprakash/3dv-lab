import { describe, expect, it } from 'vitest'
import { colorsFromSlots, defaultDecorColors, isPlaceable, slotsOf, suggestDecorFromText } from './decorCatalog'
import { FIXTURE_CATALOGUE } from './decorate/__fixtures__/catalogue'

const byId = (id: string) => {
  const item = FIXTURE_CATALOGUE.find((entry) => entry.id === id)
  if (!item) throw new Error(`no ${id} in the fixture catalogue`)
  return item
}

describe('decorCatalog helpers', () => {
  it('starts a placement from the item’s own slot defaults, with house colours for the rest', () => {
    const colors = defaultDecorColors(byId('round-table'))
    expect(colors.fabricColor).toBe('#f6f1e8')
    expect(colors.accentColor).toBe('#c9a227')
    expect(colors.frameColor).toBe('#c9c4bb')
    // An item that declares only one slot still gets three colours.
    const sparse = defaultDecorColors({ ...byId('round-table'), slots: [{ id: 'fabricColor', label: 'Cloth', defaultColor: '#123456' }] })
    expect(sparse).toEqual({ fabricColor: '#123456', frameColor: '#c9a227', accentColor: '#cf6a5a' })
  })

  it('lists slots in catalogue order', () => {
    expect(slotsOf(byId('round-table'))).toEqual(['fabricColor', 'accentColor', 'frameColor'])
  })

  it('suggests pieces a board’s text mentions, and nothing for silence', () => {
    expect(suggestDecorFromText(FIXTURE_CATALOGUE, 'A marigold mandap with a dance floor for the sangeet')).toEqual(
      expect.arrayContaining(['mandap', 'marigold-garland', 'dance-floor']),
    )
    expect(suggestDecorFromText(FIXTURE_CATALOGUE, '   ')).toEqual([])
  })
})

describe('isPlaceable', () => {
  it('offers active items and refuses deleted ones, whoever owns them', () => {
    expect(isPlaceable(byId('round-table'))).toBe(true)
    expect(isPlaceable({ ...byId('round-table'), archivedAt: '2026-09-01T00:00:00.000Z' })).toBe(false)
    expect(isPlaceable({ ...byId('round-table'), ownerId: 'user-1', archivedAt: null })).toBe(true)
  })
})

describe('colorsFromSlots', () => {
  it('fills every slot, taking the given defaults and house colours for the rest', () => {
    expect(colorsFromSlots([])).toEqual({ fabricColor: '#f3ece1', frameColor: '#c9a227', accentColor: '#cf6a5a' })
    expect(colorsFromSlots([{ id: 'frameColor', label: 'Metal', defaultColor: '#000000' }])).toEqual({
      fabricColor: '#f3ece1',
      frameColor: '#000000',
      accentColor: '#cf6a5a',
    })
  })
})
