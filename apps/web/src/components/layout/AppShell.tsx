import { Suspense, useEffect } from 'react'
import { LogOut } from 'lucide-react'
import { NavLink, Outlet, useLocation, useMatch, useNavigate } from 'react-router-dom'
import { useIsMobile } from '../../hooks/useBreakpoint'
import { useAuthStore } from '../../store/useAuthStore'
import { useDecorCatalogStore } from '../../store/useDecorCatalogStore'
import { BrandMark } from '../brand/BrandMark'
import { ListFallback, RouteFallback } from '../ui/Skeleton'
import { prefetchLikelyRoutes, prefetchRoute } from '../../routes'
import { useRouteProgress } from '../../hooks/useRouteProgress'
import { TourLauncher } from '../../tour/TourLauncher'
import { TourOverlay } from '../../tour/TourOverlay'
import { BottomNav } from './BottomNav'
import { NAV_ITEMS } from './navItems'

/**
 * The shape to hold while a page's chunk is still coming.
 *
 * The same skeleton the destination itself shows while it fetches, so the two
 * waits are one state rather than two placeholders swapping. The studio and
 * the mood board are not lists, and a grid of cards flashing before a 3D room
 * would be a worse lie than three quiet bars.
 */
function fallbackFor(path: string): React.JSX.Element {
  if (path === '/') return <ListFallback count={6} media={false} />
  if (path === '/plans' || path === '/themes' || path === '/objects') return <ListFallback count={3} />
  if (path === '/visualise') return <ListFallback count={6} />
  return <RouteFallback />
}

/** Hover and focus are both a head start; a tap gives about a tenth of a second. */
function prefetchProps(to: string): {
  onMouseEnter: () => void
  onFocus: () => void
  onTouchStart: () => void
} {
  const start = (): void => {
    prefetchRoute(to)
  }
  return { onMouseEnter: start, onFocus: start, onTouchStart: start }
}

/** Two initials for the avatar; falls back to the email when there is no name. */
function initials(source: string): string {
  const parts = source.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return (parts[0] ?? '').slice(0, 2).toUpperCase()
  return `${parts[0]?.[0] ?? ''}${parts[1]?.[0] ?? ''}`.toUpperCase()
}

/**
 * Persistent navigation, drawn to fit the screen.
 *
 * On a pointer-sized window it is a narrow icon rail rather than a full
 * sidebar: the studio has a wide tool panel of its own, and two stacked
 * sidebars would leave very little room for the 3D view. Labels appear on
 * hover, so the rail stays narrow without the icons having to be
 * self-explanatory.
 *
 * On a phone the same destinations move to a bottom bar, and the account
 * controls to a slim top bar. The two are rendered by choice rather than
 * hidden with CSS so only one set of links is ever in the document: a tour
 * step looking for a destination cannot land on the invisible copy.
 */
export function AppShell(): React.JSX.Element {
  const user = useAuthStore((state) => state.user)
  const logout = useAuthStore((state) => state.logout)
  const navigate = useNavigate()
  const location = useLocation()
  const loadDecor = useDecorCatalogStore((state) => state.load)
  const isMobile = useIsMobile()
  /*
    The studio brings its own chrome — a back arrow, the project name, the
    save state — and on a phone there is no room to stack the shell's bars on
    top of it. It is read from the route rather than handed up from the page,
    so the shell does not depend on what a page remembers to tell it.
  */
  const inStudio = useMatch('/projects/:id') !== null
  // The Visualise canvas is built the same way: its own bar, the photo underneath it.
  const inCanvas = useMatch('/visualise/:id') !== null
  const showShellChrome = isMobile && !inStudio && !inCanvas
  const progress = useRouteProgress()

  // The shell only mounts signed in, so this is "once per session": every
  // page that places or renders a piece reads the same catalogue.
  useEffect(() => {
    void loadDecor()
  }, [loadDecor])

  /*
    The two pages a signed-in session almost always reaches, fetched while the
    browser has nothing better to do. The studio is the one chunk big enough
    that its download *is* the wait, so having it already in cache is the
    difference between a pause and none. Skipped entirely when the user has
    asked to save data — see `prefetchLikelyRoutes`.
  */
  useEffect(() => prefetchLikelyRoutes(), [])

  const signOut = async (): Promise<void> => {
    await logout()
    navigate('/login', { replace: true })
  }

  return (
    <div className="flex h-full w-full overflow-hidden bg-ink-950">
      {isMobile ? null : (
      <nav className="flex w-14 shrink-0 flex-col items-center gap-1.5 border-r border-ink-700 bg-ink-900 py-3">
        <span
          title="Wedding Venue Studio"
          className="mb-2 flex h-9 w-9 items-center justify-center transition-transform duration-300 hover:rotate-[-6deg] hover:scale-110"
        >
          <BrandMark size={36} className="drop-shadow-[0_2px_8px_rgba(224,182,74,0.25)]" />
        </span>

        {NAV_ITEMS.map(({ to, label, Icon, tour }) => (
          <NavLink
            key={to}
            to={to}
            end
            aria-label={label}
            data-tour={tour}
            {...prefetchProps(to)}
            onClick={() => progress.begin(to)}
            className={({ isActive }) =>
              `group relative flex h-9 w-9 items-center justify-center rounded-lg transition-colors duration-200 ${
                isActive
                  ? 'bg-amber-400/15 text-amber-400'
                  : 'text-slate-500 hover:bg-ink-800 hover:text-slate-200'
              }`
            }
          >
            {({ isActive }) => (
              <>
                {/* A bar on the rail's edge rather than a coloured icon alone:
                    it survives a glance and reads at the edge of vision. */}
                <span
                  aria-hidden="true"
                  className={`absolute -left-3 h-5 w-[3px] rounded-r-full bg-amber-400 transition-all duration-300 ${
                    isActive ? 'opacity-100' : 'scale-y-0 opacity-0'
                  }`}
                />
                <Icon
                  size={17}
                  className="transition-transform duration-200 group-hover:scale-110 group-active:scale-95"
                />
                <span className="pointer-events-none absolute left-full z-20 ml-2 origin-left scale-90 rounded-md border border-ink-700 bg-ink-850 px-2 py-1 text-[11.5px] whitespace-nowrap text-slate-200 opacity-0 shadow-lg transition-all duration-150 group-hover:scale-100 group-hover:opacity-100">
                  {label}
                </span>
              </>
            )}
          </NavLink>
        ))}

        <div className="mt-auto flex flex-col items-center gap-2">
          <TourLauncher />
          {user ? (
            <span
              title={`${user.name} · ${user.email}`}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-ink-800 text-[11px] font-semibold text-slate-300 transition-colors hover:bg-ink-700 hover:text-amber-400"
            >
              {initials(user.name || user.email)}
            </span>
          ) : null}
          <button
            type="button"
            onClick={() => void signOut()}
            title="Sign out"
            aria-label="Sign out"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 transition-all duration-200 hover:bg-ink-800 hover:text-red-300 active:scale-95"
          >
            <LogOut size={17} />
          </button>
        </div>
      </nav>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        {showShellChrome ? (
          <header className="flex min-h-[44px] shrink-0 items-center gap-2 border-b border-ink-700 bg-ink-900 px-2">
            <span title="Wedding Venue Studio" className="flex h-9 w-9 items-center justify-center">
              <BrandMark size={32} className="drop-shadow-[0_2px_8px_rgba(224,182,74,0.25)]" />
            </span>
            <span className="flex-1" />
            {/* The rail's help button has nowhere else to go once the rail is
                gone, and a tour is exactly what a first-time phone user wants. */}
            <TourLauncher />
            {user ? (
              <span
                title={`${user.name} · ${user.email}`}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-ink-800 text-[11px] font-semibold text-slate-300"
              >
                {initials(user.name || user.email)}
              </span>
            ) : null}
            <button
              type="button"
              onClick={() => void signOut()}
              aria-label="Sign out"
              className="flex h-11 w-11 items-center justify-center rounded-lg text-slate-500 transition-transform duration-200 active:scale-95"
            >
              <LogOut size={17} />
            </button>
          </header>
        ) : null}

        {/*
          The boundary is outside the key, and that is the whole of the
          first-navigation fix.

          React only holds the page you are leaving on screen — instead of
          tearing it down for a fallback — if the boundary it hangs from is
          still the same one. The key used to sit on the element *around*
          `Suspense`, so every navigation destroyed the boundary and built a
          new one, and a boundary with no previous content has nothing to hold:
          straight to the fallback, every time. React Router already wraps
          navigation in `startTransition`; it was being thrown away here.

          Inside the boundary the key still does its job, replaying the
          entrance on each route, because without it React reuses the subtree
          and a mount-time animation never runs a second time.
        */}
        <div className="relative min-h-0 flex-1">
          {/* Silence is the cost of holding the old page, so a page that is
              taking its time says so. Two frames' worth of delay first, or it
              would flash on every prefetched click. */}
          {progress.visible ? (
            <span
              aria-hidden="true"
              className="anim-route-progress absolute inset-x-0 top-0 z-30 h-[2px] bg-amber-400"
            />
          ) : null}
          <Suspense fallback={fallbackFor(location.pathname)}>
            <div key={location.pathname} className="anim-fade h-full">
              <Outlet />
            </div>
          </Suspense>
        </div>

        {/* A sibling of the content rather than a bar floating over it: the
            page then ends where the bar begins and nothing can hide under it. */}
        {showShellChrome ? <BottomNav onNavigate={progress.begin} /> : null}
      </div>

      {/* Idle until a page starts a tour; one instance, so tours never stack. */}
      <TourOverlay />
    </div>
  )
}
