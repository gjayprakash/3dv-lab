import { CircleHelp } from 'lucide-react'
import { matchPath, useLocation } from 'react-router-dom'
import type { TourId } from '@venue/shared'
import { useTourStore } from './useTourStore'

/** The tour that belongs to a route, when it has one. */
export function tourForPath(pathname: string): TourId | null {
  if (matchPath({ path: '/', end: true }, pathname)) return 'projects'
  if (matchPath({ path: '/projects/:id', end: true }, pathname)) return 'studio'
  return null
}

/**
 * The rail's "?" — replays the current page's tour.
 *
 * Only shown where a tour exists; a help button that says "nothing here" is
 * worse than none. Sits in the rail so it is in the same place on every page.
 */
export function TourLauncher(): React.JSX.Element | null {
  const { pathname } = useLocation()
  const start = useTourStore((state) => state.start)
  const active = useTourStore((state) => state.active)
  const id = tourForPath(pathname)
  if (!id) return null

  return (
    <button
      type="button"
      onClick={() => start(id)}
      disabled={active !== null}
      title="Take the tour"
      aria-label="Take the tour of this page"
      className="group relative flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 transition-all duration-200 hover:bg-ink-800 hover:text-amber-400 active:scale-95 disabled:opacity-40"
    >
      <CircleHelp size={17} className="transition-transform duration-200 group-hover:scale-110" />
      <span className="pointer-events-none absolute left-full z-20 ml-2 origin-left scale-90 rounded-md border border-ink-700 bg-ink-850 px-2 py-1 text-[11.5px] whitespace-nowrap text-slate-200 opacity-0 shadow-lg transition-all duration-150 group-hover:scale-100 group-hover:opacity-100">
        Take the tour
      </span>
    </button>
  )
}
