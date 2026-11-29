import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  loaderFor, loadLandingPage, loadMoodBoardPage, loadObjectsPage, loadPlansPage, loadProjectsPage,
  loadStudioPage, loadUsagePage, prefetchLikelyRoutes, prefetchRoute, resetPrefetchCache,
} from './routes'
import { NAV_ITEMS, SIGNED_IN_HOME } from './components/layout/navItems'

afterEach(() => {
  resetPrefetchCache()
  vi.restoreAllMocks()
})

describe('which chunk a path needs', () => {
  it('knows the fixed pages', () => {
    expect(loaderFor('/')).toBe(loadLandingPage)
    expect(loaderFor('/projects')).toBe(loadProjectsPage)
    expect(loaderFor('/plans')).toBe(loadPlansPage)
    expect(loaderFor('/objects')).toBe(loadObjectsPage)
    expect(loaderFor('/usage')).toBe(loadUsagePage)
  })

  it('matches the ones with an id in them by prefix, and the list is not the studio', () => {
    expect(loaderFor('/projects/abc-123')).toBe(loadStudioPage)
    expect(loaderFor('/projects')).toBe(loadProjectsPage)
    expect(loaderFor('/moodboards/xyz')).toBe(loadMoodBoardPage)
  })

  it('has nothing to say about a path with no page', () => {
    expect(loaderFor('/nope')).toBeNull()
  })

  /**
   * The rail and the bottom bar hover-prefetch whatever `to` they are given,
   * so a destination this file does not recognise is a nav link that silently
   * prefetches nothing.
   */
  it('sends a signed-in visitor somewhere that exists, and that the rail offers', () => {
    expect(loaderFor(SIGNED_IN_HOME)).not.toBeNull()
    expect(NAV_ITEMS.map((item) => item.to)).toContain(SIGNED_IN_HOME)
  })

  it('covers every destination the navigation offers', () => {
    for (const item of NAV_ITEMS) {
      expect(loaderFor(item.to), `no loader for ${item.to}`).not.toBeNull()
    }
  })
})

describe('prefetching', () => {
  it('asks for a chunk once, however many times it is hovered', () => {
    // A nav link fires this on every hover and every focus; only the first
    // may start anything.
    expect(prefetchRoute('/plans')).toBe(true)
    expect(prefetchRoute('/plans')).toBe(false)
    expect(prefetchRoute('/plans')).toBe(false)
  })

  it('treats every studio path as the one studio chunk', () => {
    expect(prefetchRoute('/projects/one')).toBe(true)
    expect(prefetchRoute('/projects/two')).toBe(false)
  })

  it('does nothing for a path with no page', () => {
    expect(prefetchRoute('/nowhere')).toBe(false)
  })
})

describe('the idle prefetch', () => {
  const noConnection = (): void => { vi.stubGlobal('navigator', {}) }

  it('waits for idle rather than competing with first paint', () => {
    const idle = vi.fn().mockReturnValue(7)
    vi.stubGlobal('requestIdleCallback', idle)
    noConnection()
    prefetchLikelyRoutes()
    expect(idle).toHaveBeenCalledOnce()
    // With a timeout, so a browser that never goes idle still gets there.
    expect(idle.mock.calls[0]?.[1]).toMatchObject({ timeout: expect.any(Number) })
  })

  it('cancels a pending idle callback', () => {
    vi.stubGlobal('requestIdleCallback', vi.fn().mockReturnValue(7))
    const cancel = vi.fn()
    vi.stubGlobal('cancelIdleCallback', cancel)
    noConnection()
    prefetchLikelyRoutes()()
    expect(cancel).toHaveBeenCalledWith(7)
  })

  it('falls back to a timer where there is no idle callback', () => {
    vi.stubGlobal('requestIdleCallback', undefined)
    const timer = vi.fn().mockReturnValue(3)
    vi.stubGlobal('setTimeout', timer)
    noConnection()
    prefetchLikelyRoutes()
    expect(timer).toHaveBeenCalledOnce()
  })

  it('does not spend a metered connection on a guess', () => {
    const idle = vi.fn()
    const timer = vi.fn()
    vi.stubGlobal('requestIdleCallback', idle)
    vi.stubGlobal('setTimeout', timer)
    vi.stubGlobal('navigator', { connection: { saveData: true } })
    prefetchLikelyRoutes()
    expect(idle).not.toHaveBeenCalled()
    expect(timer).not.toHaveBeenCalled()
  })

  it('returns a cancel that is safe to call', () => {
    vi.stubGlobal('navigator', { connection: { saveData: true } })
    expect(() => prefetchLikelyRoutes()()).not.toThrow()
  })
})
