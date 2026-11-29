import { beforeEach, describe, expect, it } from 'vitest'
import { FIXTURE_CATALOGUE } from '../utils/decorate/__fixtures__/catalogue'
import { useDecorCatalogStore } from './useDecorCatalogStore'
import { useVenueStore } from './useVenueStore'

const sofa = FIXTURE_CATALOGUE.find((item) => item.id === 'round-table')
if (!sofa) throw new Error('no round-table in the fixture catalogue')

/** The catalogue as the studio would hold it: a live sofa, and a deleted one still known by id. */
const deletedSofa = { ...sofa, id: 'deleted-sofa', ownerId: 'user-1', archivedAt: '2026-09-01T00:00:00.000Z' }

describe('useVenueStore.addDecor', () => {
  beforeEach(() => {
    useDecorCatalogStore.setState({ byId: new Map([[sofa.id, sofa], [deletedSofa.id, deletedSofa]]) })
    useVenueStore.setState({ decor: [], selectedDecorId: null, pendingDecorId: null })
  })

  it('places a live item and selects it', () => {
    const id = useVenueStore.getState().addDecor(sofa.id, [1, 0, 2])
    expect(id).not.toBeNull()
    expect(useVenueStore.getState().decor).toHaveLength(1)
    expect(useVenueStore.getState().selectedDecorId).toBe(id)
  })

  it('refuses a deleted item even though the catalogue still knows it', () => {
    useVenueStore.setState({ pendingDecorId: deletedSofa.id })
    expect(useVenueStore.getState().addDecor(deletedSofa.id, [1, 0, 2])).toBeNull()
    expect(useVenueStore.getState().decor).toHaveLength(0)
    // The armed item stays armed; nothing was placed, so nothing was consumed.
    expect(useVenueStore.getState().pendingDecorId).toBe(deletedSofa.id)
  })

  it('refuses an id the catalogue has never heard of', () => {
    expect(useVenueStore.getState().addDecor('never-existed', [0, 0, 0])).toBeNull()
  })
})
