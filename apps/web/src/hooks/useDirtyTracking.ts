import { useEffect } from 'react'
import { useStore } from '../store/useStore'
import { useVenueStore } from '../store/useVenueStore'
import { useProjectStore } from '../store/useProjectStore'

/**
 * The slices of state that actually get saved.
 *
 * Compared by reference, which is exact and cheap: Zustand replaces the
 * reference for any slice it changes, so a changed reference means a real edit.
 * Serialising the whole scene to compare it would mean stringifying the
 * mood-board raster on every keystroke.
 *
 * View state is deliberately absent — orbiting the camera, selecting an object
 * or switching to Walk is not an unsaved change.
 */
function persistedSlices(): readonly unknown[] {
  const plan = useStore.getState()
  const venue = useVenueStore.getState()
  return [
    plan.wallPaths,
    plan.planFitSize,
    plan.planFileName,
    venue.moodBoard.swatches,
    venue.moodBoard.preview,
    venue.moodBoard.fileName,
    venue.activeThemeId,
    venue.surfaceColors,
    venue.texturedSurfaces,
    venue.decor,
  ]
}

/** Flags the open project dirty when any saved state changes. */
export function useDirtyTracking(): void {
  useEffect(() => {
    let previous = persistedSlices()

    const check = (): void => {
      const next = persistedSlices()
      const changed = next.some((value, index) => value !== previous[index])
      previous = next
      if (changed) useProjectStore.getState().markDirty()
    }

    const unsubscribePlan = useStore.subscribe(check)
    const unsubscribeVenue = useVenueStore.subscribe(check)
    return () => {
      unsubscribePlan()
      unsubscribeVenue()
    }
  }, [])
}
