import { gsap } from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import { prefersReducedMotion } from '../../utils/motion'

/**
 * The page's motion rules, in one place.
 *
 * Three things every sequence on this page obeys, so they are not re-argued
 * per section:
 *
 *  - Only `transform` and `opacity` are animated. Anything else is a layout
 *    or a paint on a page whose whole budget is photographs.
 *  - Reduced motion is not a lesser version, it is no version: elements start
 *    where they end, nothing pins, nothing scrubs. `reveal` and `pin` return
 *    without doing anything, and the markup is already in its final state.
 *  - Below the desktop breakpoint nothing pins and nothing scrubs either.
 *    A pinned section on a phone fights the browser's own scroll.
 *
 * ScrollTrigger is registered once, here, rather than at each import site.
 */
gsap.registerPlugin(ScrollTrigger)

/** Matches the Tailwind `md` breakpoint: below it, the page only stacks and fades. */
export const DESKTOP = '(min-width: 768px)'

/** The app's two easings, as GSAP knows them; the same curves as `--ease-soft` and `--ease-spring`. */
export const EASE_SOFT = 'power3.out'
export const EASE_SPRING = 'back.out(1.4)'

export function still(): boolean {
  return prefersReducedMotion()
}

export function narrow(): boolean {
  return typeof window !== 'undefined' && !window.matchMedia(DESKTOP).matches
}

/**
 * The page's one reveal: up twenty-four pixels and in, as the element comes
 * into view, staggered when there are several.
 *
 * Deliberately modest. The research's line is that motion should demonstrate
 * something; a reveal demonstrates nothing, so it stays quiet and quick and
 * gets out of the way of the pictures, which are the argument.
 */
export function reveal(targets: gsap.TweenTarget, options: { readonly stagger?: number; readonly trigger?: Element } = {}): void {
  if (still()) return
  gsap.from(targets, {
    opacity: 0,
    y: 24,
    duration: 0.62,
    ease: EASE_SOFT,
    stagger: options.stagger ?? 0.08,
    scrollTrigger: { trigger: options.trigger ?? (targets as Element), start: 'top 85%', once: true },
  })
}
