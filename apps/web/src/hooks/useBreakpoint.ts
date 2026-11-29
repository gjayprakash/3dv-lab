import { useMediaQuery } from '../utils/motion'

/**
 * The two questions the app asks about a device, kept apart on purpose.
 *
 * *Layout* is a width question: a 330px panel beside a canvas does not fit on
 * a phone, whatever it is pointed at. *Input* is a pointer question: a gizmo
 * with 8px handles is unusable with a finger, on a phone or on a 27" touch
 * display. Conflating them gives a desktop layout with no way to move an
 * object, or a phone layout on a laptop someone happened to tap once — so
 * every call site names which of the two it means.
 */

/** Below Tailwind's `md`: the touch layout. */
const MOBILE = '(max-width: 767px)'
/** A finger or a stylus rather than a mouse. */
const COARSE = '(pointer: coarse)'

export function useIsMobile(): boolean {
  return useMediaQuery(MOBILE)
}

export function useIsTouch(): boolean {
  return useMediaQuery(COARSE)
}

/**
 * The same question outside React.
 *
 * Stores and parsers decide things — a texture's size, whether to warn about a
 * file — before any component is involved and cannot call a hook, exactly as
 * `prefersReducedMotion` exists beside `useReducedMotion`.
 */
export function isMobileViewport(): boolean {
  return typeof window !== 'undefined' && window.matchMedia(MOBILE).matches
}
