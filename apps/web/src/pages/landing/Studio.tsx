import { Suspense, lazy, useEffect, useRef, useState } from 'react'
import { useGSAP } from '@gsap/react'
import { STUDIO } from './copy'
import { DESKTOP, reveal, still } from './motion'
import { Picture, hasPicture } from './Picture'

const StudioScene = lazy(() => import('./three/StudioScene').then((module) => ({ default: module.StudioScene })))

/** Start fetching three.js when the section is this far away, not before. */
const PRELOAD_MARGIN = '80% 0px'

/**
 * The 3D moment: the same venue the sign-in page stands up, built again here.
 *
 * It is the product rather than a picture of it — the demo plan through the
 * studio's own `buildWallGeometries`, dressed with the studio's own decor
 * primitives in the studio's own colour slots. The room draws itself in the
 * order the product works in: the plan as gold lines on the floor, the walls
 * rising out of them, then the furniture arriving piece by piece, under a slow
 * orbit.
 *
 * The cost is kept off the critical path three ways. The chunk is a dynamic
 * import that does not start until the section is nearly in view, so neither
 * Lighthouse run nor a visitor who never scrolls pays for it. Nothing mounts
 * below the desktop breakpoint or when motion is reduced — those get a still
 * of the same room. And the canvas stops rendering frames once the section
 * leaves the viewport, without being torn down and rebuilt.
 */
export function Studio(): React.JSX.Element {
  const root = useRef<HTMLElement>(null)
  const [near, setNear] = useState(false)
  const [live, setLive] = useState(false)

  // Only a wide screen with motion allowed gets the canvas at all.
  useEffect(() => {
    if (still() || typeof window === 'undefined') return
    if (!window.matchMedia(DESKTOP).matches) return
    const element = root.current
    if (!element) return
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          setNear(true)
          observer.disconnect()
        }
      },
      { rootMargin: PRELOAD_MARGIN },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  // And it only renders frames while it is on screen. Paused, not unmounted:
  // a remount would replay the build-up every time the section scrolled past.
  useEffect(() => {
    if (!near) return
    const element = root.current
    if (!element) return
    const observer = new IntersectionObserver(([entry]) => setLive(entry?.isIntersecting ?? false), { threshold: 0 })
    observer.observe(element)
    return () => observer.disconnect()
  }, [near])

  useGSAP(
    () => {
      reveal('[data-studio-reveal]', { trigger: root.current ?? undefined, stagger: 0.08 })
    },
    { scope: root },
  )

  return (
    <section ref={root} className="border-y border-ink-800 bg-ink-900/40 px-5 py-20 sm:px-8 sm:py-24">
      <div className="mx-auto max-w-6xl">
        <div data-studio-reveal className="max-w-2xl">
          <h2 className="font-display text-[clamp(1.6rem,3.6vw,2.4rem)] leading-tight tracking-tight text-slate-100">{STUDIO.title}</h2>
          <p className="mt-3 text-[15px] leading-relaxed text-slate-400">{STUDIO.body}</p>
          <p className="mt-2 text-[12.5px] text-slate-400">{STUDIO.specs}</p>
        </div>

        {/* The card is a desktop thing, like the sign-in panel's scene: a phone
            gets the claim in words rather than an empty frame or a picture of a
            picture. A still, once one is captured, fills it on both. */}
        <div
          data-studio-reveal
          className={`relative mt-8 aspect-[16/9] overflow-hidden rounded-2xl border border-ink-700 bg-[radial-gradient(70%_70%_at_50%_30%,#1b212b,#0d1014)] shadow-[0_30px_80px_-40px_rgba(0,0,0,0.9)] ${
            hasPicture('studio-room') ? '' : 'hidden md:block'
          }`}
        >
          {near ? (
            <Suspense fallback={<StillRoom />}>
              <StudioScene paused={!live} />
            </Suspense>
          ) : (
            <StillRoom />
          )}
          <p className="pointer-events-none absolute bottom-4 left-4 max-w-md rounded-full border border-ink-700 bg-ink-950/85 px-3 py-1.5 text-[12px] text-slate-300 backdrop-blur">
            {STUDIO.caption}
          </p>
        </div>
      </div>
    </section>
  )
}

/**
 * What stands in for the canvas: a still of the same room. Shown on a phone,
 * on reduced motion, while the chunk is arriving, and off screen. Until a
 * still is captured it is the card's own warm wash rather than a placeholder
 * with a broken picture in it.
 */
function StillRoom(): React.JSX.Element {
  if (!hasPicture('studio-room')) return <div aria-hidden className="h-full w-full" />
  return (
    <Picture
      name="studio-room"
      alt="The demo venue as a lit 3D room: a floral arch on the stage, banquet tables and chandeliers"
      sizes="(min-width: 768px) 90vw, 100vw"
      className="h-full w-full object-cover"
    />
  )
}
