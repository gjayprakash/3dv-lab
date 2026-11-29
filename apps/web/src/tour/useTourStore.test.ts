import { beforeEach, describe, expect, it } from 'vitest'
import { TOURS } from './steps'
import { useTourStore } from './useTourStore'

describe('useTourStore', () => {
  beforeEach(() => useTourStore.setState({ active: null, step: 0, ended: null }))

  it('walks a tour forward and back, and reports finishing', () => {
    const store = useTourStore.getState()
    store.start('studio')
    expect(useTourStore.getState()).toMatchObject({ active: 'studio', step: 0, ended: null })

    store.next()
    store.next()
    store.back()
    expect(useTourStore.getState().step).toBe(1)

    // Back never goes past the first step.
    store.back()
    store.back()
    expect(useTourStore.getState().step).toBe(0)

    for (let i = 0; i < TOURS.studio.steps.length; i++) store.next()
    expect(useTourStore.getState()).toMatchObject({ active: null, ended: { id: 'studio', how: 'finished' } })
  })

  it('reports a skip as a skip, and acknowledging clears it', () => {
    const store = useTourStore.getState()
    store.start('projects')
    store.next()
    store.skip()
    expect(useTourStore.getState()).toMatchObject({ active: null, ended: { id: 'projects', how: 'skipped' } })
    store.acknowledge()
    expect(useTourStore.getState().ended).toBeNull()
  })

  it('does nothing when no tour is running', () => {
    const store = useTourStore.getState()
    store.next()
    store.back()
    store.skip()
    expect(useTourStore.getState()).toMatchObject({ active: null, step: 0, ended: null })
  })

  it('starting a tour discards an unacknowledged ending', () => {
    const store = useTourStore.getState()
    store.start('projects')
    store.skip()
    store.start('studio')
    expect(useTourStore.getState()).toMatchObject({ active: 'studio', ended: null })
  })

  it('every step that names a target names one only once per tour', () => {
    for (const tour of Object.values(TOURS)) {
      const targets = tour.steps.map((step) => step.target).filter((target): target is string => Boolean(target))
      expect(new Set(targets).size).toBe(targets.length)
      expect(tour.steps.length).toBeGreaterThan(0)
    }
  })
})
