import { useEffect, useRef } from 'react'
import type { TourId } from '@venue/shared'
import { useAuthStore } from '../store/useAuthStore'
import { useTourStore } from './useTourStore'

/** Long enough for the page's entrance to settle before the spotlight lands. */
const SETTLE_MS = 700

/**
 * Starts a page's tour the first time this account sees the page.
 *
 * "First time" is the account's record, not the browser's, so a user who signs
 * in on another machine is not toured twice — and one who skipped is not
 * toured again either. `ready` lets a page hold the tour until what it points
 * at exists: the studio waits for its project to load.
 *
 * Whoever ends the run — finish or skip — marks the tour seen; the same hook
 * does that, so a replay from the rail is recorded the same way.
 */
export function useAutoTour(id: TourId, ready = true): void {
  const user = useAuthStore((state) => state.user)
  const completeTour = useAuthStore((state) => state.completeTour)
  const active = useTourStore((state) => state.active)
  const ended = useTourStore((state) => state.ended)
  const start = useTourStore((state) => state.start)
  const acknowledge = useTourStore((state) => state.acknowledge)
  const offered = useRef(false)

  const seen = user?.toursCompleted.includes(id) ?? true

  useEffect(() => {
    if (!ready || seen || active || offered.current) return
    offered.current = true
    const timer = window.setTimeout(() => start(id), SETTLE_MS)
    return () => window.clearTimeout(timer)
  }, [ready, seen, active, id, start])

  useEffect(() => {
    if (!ended || ended.id !== id) return
    acknowledge()
    void completeTour(id)
  }, [ended, id, acknowledge, completeTour])
}
