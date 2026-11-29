import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DecorDefinition } from '@venue/shared'
import { FIXTURE_CATALOGUE } from '../utils/decorate/__fixtures__/catalogue'

const calls = vi.hoisted(() => ({ deleteDecor: vi.fn(), restoreDecor: vi.fn(), decorUsage: vi.fn(), listDecor: vi.fn() }))

vi.mock('../api/client', async () => {
  const actual = await vi.importActual<typeof import('../api/client')>('../api/client')
  return { ...actual, api: { ...actual.api, ...calls } }
})

const { useDecorCatalogStore } = await import('./useDecorCatalogStore')

const table = FIXTURE_CATALOGUE.find((item) => item.id === 'round-table')
if (!table) throw new Error('no round-table in the fixture catalogue')
const mine: DecorDefinition = { ...table, id: 'mine-1', name: 'My arch', ownerId: 'user-1' }
const gone: DecorDefinition = { ...table, id: 'gone-1', name: 'Old arch', ownerId: 'user-1', archivedAt: '2026-09-01T00:00:00.000Z' }

describe('useDecorCatalogStore deleted items', () => {
  beforeEach(() => {
    calls.deleteDecor.mockReset()
    calls.restoreDecor.mockReset()
    calls.listDecor.mockReset()
    useDecorCatalogStore.setState({
      items: [table, mine],
      archived: [gone],
      byId: new Map([[table.id, table], [mine.id, mine], [gone.id, gone]]),
      status: 'ready',
      error: null,
    })
  })

  it('splits a full load into placeable items and deleted ones, all known by id', async () => {
    calls.listDecor.mockResolvedValue([table, mine, gone])
    await useDecorCatalogStore.getState().load(true)
    const state = useDecorCatalogStore.getState()
    expect(state.items.map((item) => item.id)).toEqual([table.id, mine.id])
    expect(state.archived.map((item) => item.id)).toEqual([gone.id])
    expect(state.byId.get(gone.id)?.archivedAt).not.toBeNull()
    expect(calls.listDecor).toHaveBeenCalledWith(true)
  })

  it('archives optimistically, keeps the item known by id, and rolls back a refusal', async () => {
    calls.deleteDecor.mockResolvedValue({ id: mine.id })
    await useDecorCatalogStore.getState().remove(mine.id)
    let state = useDecorCatalogStore.getState()
    expect(state.items.map((item) => item.id)).toEqual([table.id])
    expect(state.archived.map((item) => item.id)).toEqual([gone.id, mine.id])
    // Still resolvable: a placement of it keeps rendering, and the inspector can say it is deleted.
    expect(state.byId.get(mine.id)?.archivedAt).not.toBeNull()
    expect(calls.deleteDecor).toHaveBeenCalledWith(mine.id)

    useDecorCatalogStore.setState({ items: [table, mine], archived: [gone], byId: new Map([[table.id, table], [mine.id, mine], [gone.id, gone]]) })
    calls.deleteDecor.mockRejectedValue(new Error('server said no'))
    await useDecorCatalogStore.getState().remove(mine.id)
    state = useDecorCatalogStore.getState()
    expect(state.items.map((item) => item.id)).toEqual([table.id, mine.id])
    expect(state.archived.map((item) => item.id)).toEqual([gone.id])
    expect(state.byId.get(mine.id)?.archivedAt).toBeNull()
    expect(state.error).toBe('server said no')
  })

  it('restores with what the server returns', async () => {
    const restored = { ...gone, archivedAt: null }
    calls.restoreDecor.mockResolvedValue(restored)
    await useDecorCatalogStore.getState().restore(gone.id)
    const state = useDecorCatalogStore.getState()
    expect(state.archived).toEqual([])
    expect(state.items.map((item) => item.id)).toEqual([table.id, mine.id, gone.id])
    expect(state.byId.get(gone.id)?.archivedAt).toBeNull()
  })

  it('drops a permanently removed item, and reports a refusal without touching the list', async () => {
    calls.deleteDecor.mockRejectedValue(new Error('still placed in 1 project'))
    await useDecorCatalogStore.getState().removePermanently(gone.id)
    expect(useDecorCatalogStore.getState().archived.map((item) => item.id)).toEqual([gone.id])
    expect(useDecorCatalogStore.getState().error).toBe('still placed in 1 project')

    calls.deleteDecor.mockResolvedValue({ id: gone.id })
    await useDecorCatalogStore.getState().removePermanently(gone.id)
    const state = useDecorCatalogStore.getState()
    expect(state.archived).toEqual([])
    expect(state.byId.has(gone.id)).toBe(false)
    expect(state.error).toBeNull()
    expect(calls.deleteDecor).toHaveBeenLastCalledWith(gone.id, true)
  })
})
