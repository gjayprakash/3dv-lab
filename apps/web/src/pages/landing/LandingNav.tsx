import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Menu, X } from 'lucide-react'
import { BRAND, NAV } from './copy'

/** Past this much scroll the bar stops being a transparent overlay and becomes a surface. */
const SOLID_AT = 40
/** Ignore scrolls smaller than this, so a trackpad's jitter cannot flicker the bar. */
const HYSTERESIS = 8

/**
 * The bar over the hero: transparent to start, a surface once the page moves,
 * gone on the way down and back on the way up.
 *
 * Hiding is a transform, never a change of height or position, so the bar
 * never takes part in layout after the first paint. The scroll listener is
 * passive and does nothing but compare two numbers; the class changes it makes
 * are on one element.
 */
export function LandingNav(): React.JSX.Element {
  const bar = useRef<HTMLElement>(null)
  const lastY = useRef(0)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    const element = bar.current
    if (!element) return
    lastY.current = window.scrollY

    const onScroll = (): void => {
      const y = Math.max(0, window.scrollY)
      const delta = y - lastY.current
      element.classList.toggle('is-solid', y > SOLID_AT)
      if (Math.abs(delta) > HYSTERESIS) {
        // Never hide over the hero itself: a bar that vanishes on the first
        // flick looks broken rather than considerate.
        element.classList.toggle('is-hidden', delta > 0 && y > SOLID_AT * 4)
        lastY.current = y
      }
    }

    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  return (
    <header
      ref={bar}
      className="fixed inset-x-0 top-0 z-50 border-b border-transparent transition-[transform,background-color,border-color] duration-300 [transition-timing-function:var(--ease-soft)] [&.is-hidden]:-translate-y-full [&.is-solid]:border-ink-800 [&.is-solid]:bg-ink-950/90 [&.is-solid]:backdrop-blur"
    >
      <nav className="mx-auto flex h-16 max-w-7xl items-center gap-6 px-5 sm:px-8" aria-label="Main">
        <a href="#top" className="font-display text-[17px] tracking-tight text-slate-100">
          {BRAND}
        </a>

        <div className="ml-auto hidden items-center gap-7 md:flex">
          {NAV.links.map((link) => (
            <a key={link.href} href={link.href} className="text-[13.5px] text-slate-400 transition-colors hover:text-slate-100">
              {link.label}
            </a>
          ))}
          <Link to="/login" className="text-[13.5px] text-slate-400 transition-colors hover:text-slate-100">
            {NAV.signIn}
          </Link>
          <Link
            to="/signup"
            className="rounded-lg bg-accent px-4 py-2 text-[13.5px] font-semibold text-ink-950 transition-transform duration-150 [transition-timing-function:var(--ease-spring)] hover:scale-[1.03]"
          >
            {NAV.cta}
          </Link>
        </div>

        <div className="ml-auto flex items-center gap-3 md:hidden">
          <Link to="/signup" className="rounded-lg bg-accent px-3.5 py-1.5 text-[13px] font-semibold text-ink-950">
            {NAV.cta}
          </Link>
          <button
            type="button"
            onClick={() => setOpen((was) => !was)}
            aria-expanded={open}
            aria-label={open ? 'Close menu' : 'Open menu'}
            className="rounded-lg border border-ink-700 p-1.5 text-slate-300"
          >
            {open ? <X size={18} /> : <Menu size={18} />}
          </button>
        </div>
      </nav>

      {open ? (
        <div className="border-t border-ink-800 bg-ink-950/95 px-5 py-4 backdrop-blur md:hidden">
          <ul className="flex flex-col gap-1">
            {NAV.links.map((link) => (
              <li key={link.href}>
                <a href={link.href} onClick={() => setOpen(false)} className="block py-2 text-[15px] text-slate-300">
                  {link.label}
                </a>
              </li>
            ))}
            <li>
              <Link to="/login" className="block py-2 text-[15px] text-slate-300">
                {NAV.signIn}
              </Link>
            </li>
          </ul>
        </div>
      ) : null}
    </header>
  )
}
