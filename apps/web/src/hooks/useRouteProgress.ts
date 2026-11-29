import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'

/**
 * Whether a navigation is in flight, and whether it has lasted long enough to
 * be worth saying so.
 *
 * React Router already wraps navigation in `startTransition`, which is what
 * keeps the page you are leaving on screen instead of blanking it to a
 * fallback. The cost of that is silence: a transition that is waiting on a
 * chunk is not visible in the committed tree at all — the old page is still
 * rendered and nothing in it knows the new one is coming. `useNavigation`
 * would answer this, but it belongs to the data router and this app routes
 * declaratively.
 *
 * So the answer comes from the click. `begin` is called by the links; the
 * location settling on the destination ends it. That misses the back button
 * and programmatic pushes, which is a real limit and an acceptable one: this
 * drives a progress bar, and the worst case is a slow back-navigation that
 * shows the old page a moment longer without a bar.
 */

/**
 * Below this, a bar would flash rather than inform.
 *
 * A prefetched chunk resolves in single-digit milliseconds and most of them
 * are prefetched, so without a delay the common case is a bar appearing and
 * vanishing on every click — which is the flicker this work exists to remove.
 */
const PATIENCE_MS = 150

export interface RouteProgress {
  /** Call as a navigation starts, with where it is going. */
  readonly begin: (to: string) => void
  /** True only once the navigation has outlasted `PATIENCE_MS`. */
  readonly visible: boolean
}

export function useRouteProgress(): RouteProgress {
  const { pathname } = useLocation()
  const [target, setTarget] = useState<string | null>(null)
  const [visible, setVisible] = useState(false)
  const settled = useRef(pathname)

  // The destination has arrived — the transition committed.
  useEffect(() => {
    settled.current = pathname
    setTarget((pending) => (pending === pathname ? null : pending))
  }, [pathname])

  const waiting = target !== null && target !== pathname
  useEffect(() => {
    if (!waiting) {
      setVisible(false)
      return
    }
    const timer = window.setTimeout(() => setVisible(true), PATIENCE_MS)
    return () => window.clearTimeout(timer)
  }, [waiting])

  return {
    begin: (to: string) => {
      // A link to where we already are starts nothing.
      if (to !== pathname) setTarget(to)
    },
    visible,
  }
}
