import { useEffect, useState } from 'react'

const QUERY = '(prefers-reduced-motion: reduce)'

/**
 * Whether the viewer has asked for less motion.
 *
 * CSS animations honour the setting through one blanket rule in `tailwind.css`,
 * but anything driven from JavaScript — a `useFrame` loop, a canvas — never
 * reaches that rule and has to ask.
 */
export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia(QUERY).matches
}

/** Live version, for deciding whether to mount something that moves. */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(prefersReducedMotion)

  useEffect(() => {
    const media = window.matchMedia(QUERY)
    const update = (): void => setReduced(media.matches)
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])

  return reduced
}

/**
 * Tracks a media query.
 *
 * Used to keep the sign-in page's 3D scene off narrow screens, where the panel
 * holding it is display:none — a canvas in a hidden element gets a zero-sized
 * drawing buffer, and paying for a WebGL context nobody can see is worse than
 * not having one.
 */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(
    () => typeof window !== 'undefined' && window.matchMedia(query).matches,
  )

  useEffect(() => {
    const media = window.matchMedia(query)
    const update = (): void => setMatches(media.matches)
    update()
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [query])

  return matches
}
