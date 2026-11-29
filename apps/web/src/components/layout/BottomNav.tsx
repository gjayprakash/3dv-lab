import { NavLink } from 'react-router-dom'
import { prefetchRoute } from '../../routes'
import { NAV_ITEMS } from './navItems'

/**
 * The phone's navigation: the rail laid on its side along the bottom edge.
 *
 * Bottom rather than top because a phone is held low and reached with a
 * thumb, and because every app the user already has puts it there — an icon
 * rail down the left of a 390px screen would cost a seventh of the width and
 * still be the least familiar thing on the page. Labels are spelled out
 * rather than hidden behind a hover a finger cannot perform.
 */
export function BottomNav({
  /** Told where a tap is heading, so the shell can show it is working. */
  onNavigate,
}: {
  readonly onNavigate?: (to: string) => void
}): React.JSX.Element {
  return (
    <nav
      aria-label="Main"
      // The strip below the last row is the phone's home indicator; padding it
      // keeps the labels off the gesture area without faking a taller bar.
      className="flex shrink-0 border-t border-ink-700 bg-ink-900 pb-safe-b"
    >
      {NAV_ITEMS.map(({ to, label, short, Icon, tour }) => (
        <NavLink
          key={to}
          to={to}
          end
          aria-label={label}
          data-tour={tour}
          // A tap fires touchstart about a tenth of a second before the click,
          // which is most of a chunk on a good connection. Hover is here too:
          // this bar is shown by window width, not by input device, so a
          // narrow desktop window gets it with a mouse.
          onTouchStart={() => prefetchRoute(to)}
          onMouseEnter={() => prefetchRoute(to)}
          onFocus={() => prefetchRoute(to)}
          onClick={() => onNavigate?.(to)}
          className={({ isActive }) =>
            `relative flex min-h-[56px] flex-1 flex-col items-center justify-center gap-1 text-[10px] font-medium transition-colors duration-200 ${
              isActive ? 'text-amber-400' : 'text-slate-500 active:text-slate-200'
            }`
          }
        >
          {({ isActive }) => (
            <>
              {/* The rail marks the active route with a bar on its edge; the
                  same mark on the top edge here, so the two read as one thing. */}
              <span
                aria-hidden="true"
                className={`absolute top-0 h-[2px] w-8 rounded-b-full bg-amber-400 transition-opacity duration-300 ${
                  isActive ? 'opacity-100' : 'opacity-0'
                }`}
              />
              <Icon size={18} />
              {short}
            </>
          )}
        </NavLink>
      ))}
    </nav>
  )
}
