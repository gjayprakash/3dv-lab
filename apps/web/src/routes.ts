/**
 * Every page's chunk, named once.
 *
 * `lazy()` and the prefetch have to call the *same* `import()` — a second one
 * written out with the same path string is a second module request as far as
 * the bundler is concerned, and prefetching a chunk the router will not use
 * costs the download twice and saves nothing. So the loaders live here and
 * both sides reference them.
 */

import { SIGNED_IN_HOME } from './components/layout/navItems'

export const loadLandingPage = () => import('./pages/LandingPage')
export const loadAuthPage = () => import('./pages/AuthPage')
export const loadProjectsPage = () => import('./pages/ProjectsPage')
export const loadPlansPage = () => import('./pages/PlansPage')
export const loadThemesPage = () => import('./pages/ThemesPage')
export const loadMoodBoardPage = () => import('./pages/MoodBoardPage')
export const loadObjectsPage = () => import('./pages/ObjectsPage')
export const loadUsagePage = () => import('./pages/UsagePage')
export const loadStudioPage = () => import('./pages/StudioPage')
export const loadVisualisePage = () => import('./pages/VisualisePage')
export const loadVisualiseFolderPage = () => import('./pages/VisualiseFolderPage')
export const loadVisualiseCanvasPage = () => import('./pages/VisualiseCanvasPage')

type Loader = () => Promise<unknown>

/** The fixed paths, exactly as `NAV_ITEMS` and the route table spell them. */
const BY_PATH: Readonly<Record<string, Loader>> = {
  // The front door is public and the list is behind it; a signed-in visitor to
  // "/" is redirected to "/projects", so both are worth knowing about.
  '/': loadLandingPage,
  '/projects': loadProjectsPage,
  '/plans': loadPlansPage,
  '/themes': loadThemesPage,
  '/objects': loadObjectsPage,
  '/usage': loadUsagePage,
  '/visualise': loadVisualisePage,
  '/login': loadAuthPage,
  '/signup': loadAuthPage,
}

/**
 * The ones with an id in them, matched by prefix. Order matters: the longer,
 * more specific prefix has to be tried first, or a wedding's venues would
 * load the canvas chunk.
 */
const BY_PREFIX: readonly (readonly [string, Loader])[] = [
  ['/projects/', loadStudioPage],
  ['/moodboards/', loadMoodBoardPage],
  ['/visualise/folders/', loadVisualiseFolderPage],
  ['/visualise/', loadVisualiseCanvasPage],
]

/** Which chunk a path needs, or null for a path with no page of its own. */
export function loaderFor(path: string): Loader | null {
  const exact = BY_PATH[path]
  if (exact) return exact
  for (const [prefix, loader] of BY_PREFIX) if (path.startsWith(prefix)) return loader
  return null
}

/**
 * Chunks already asked for.
 *
 * The browser caches a module by URL, so a repeat `import()` is cheap — but a
 * nav link fires this on every hover and every focus, and a promise per
 * mouse-over for no reason is still a promise per mouse-over.
 */
const asked = new Set<Loader>()

/**
 * Start a page's download before it is needed. True when this call is what
 * started it.
 *
 * A hover is most of a second before the click on a pointer, and a focus is
 * longer still on a keyboard — enough for a chunk that would otherwise be the
 * first half of the wait. Failure is deliberately swallowed: this is a guess
 * about what happens next, and a guess that fails must not surface as an
 * error. The real navigation will ask again and report properly.
 */
export function prefetchRoute(path: string): boolean {
  const loader = loaderFor(path)
  if (!loader || asked.has(loader)) return false
  asked.add(loader)
  void loader().catch(() => asked.delete(loader))
  return true
}

/**
 * The browser bits this needs, read off `globalThis` rather than as bare
 * globals.
 *
 * Not ceremony: `requestIdleCallback` does not exist in Safari and none of
 * these exist in the test runner, which is plain Node with no DOM. Reading
 * them through one narrow type means the absent cases are handled rather than
 * thrown, and a test can stand in for them.
 */
interface IdleHost {
  requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number
  cancelIdleCallback?: (handle: number) => void
  setTimeout?: (callback: () => void, ms: number) => number
  clearTimeout?: (handle: number) => void
  navigator?: { connection?: { saveData?: boolean } }
}

const host = (): IdleHost => globalThis as unknown as IdleHost

/** How long to wait for an idle moment before taking one anyway. */
const IDLE_TIMEOUT_MS = 4000
/** Safari has no idle callback; long enough to be clear of first paint. */
const AFTER_PAINT_MS = 1500

/**
 * The pages a signed-in user reaches next, fetched while nothing else is
 * happening.
 *
 * Projects because it is where every session starts, and the studio because it
 * is the one chunk large enough that its download is the wait. Only on idle,
 * so this never competes with the page the user is actually looking at, and
 * never when the browser reports a metered connection or Data Saver — a
 * speculative couple of megabytes is somebody's money, and a guess does not
 * get to spend it.
 *
 * Returns its own cancel, so a shell that unmounts before the idle moment
 * arrives does not fetch anything.
 */
export function prefetchLikelyRoutes(): () => void {
  const self = host()
  if (self.navigator?.connection?.saveData === true) return () => {}

  const run = (): void => {
    // Where a signed-in user goes next. Never "/", which is the public
    // landing chunk and has nothing for them in it.
    prefetchRoute(SIGNED_IN_HOME)
    prefetchRoute('/projects')
    // Any studio path resolves to the same chunk; the id is not used.
    prefetchRoute('/projects/prefetch')
  }

  if (typeof self.requestIdleCallback === 'function') {
    const handle = self.requestIdleCallback(run, { timeout: IDLE_TIMEOUT_MS })
    return () => self.cancelIdleCallback?.(handle)
  }
  if (typeof self.setTimeout === 'function') {
    const timer = self.setTimeout(run, AFTER_PAINT_MS)
    return () => self.clearTimeout?.(timer)
  }
  return () => {}
}

/** Test seam: lets a test start from a clean slate. */
export function resetPrefetchCache(): void {
  asked.clear()
}
