import { Suspense, lazy, useEffect, useState } from 'react'
import { Hero } from './landing/Hero'
import { LandingNav } from './landing/LandingNav'

/**
 * Everything under the fold, in its own chunk.
 *
 * The hero is the whole first impression and it needs React and two
 * photographs, nothing else — so GSAP, ScrollTrigger, the five-look gallery
 * and the walkthrough film all live here, behind a dynamic import that starts
 * only once the hero has painted. It halves what the browser has to parse
 * before the visitor sees a dressed venue, on the phone where that matters.
 */
const BelowTheFold = lazy(() => import('./landing/BelowTheFold').then((module) => ({ default: module.BelowTheFold })))

/**
 * The public front door.
 *
 * One job: get a decorator to upload a venue photograph. Every section exists
 * to make that worth thirty seconds, and every picture on the page came out of
 * the product itself — the hero's before and after, the five looks on one
 * lawn, the walkthrough film. Nothing here is a mock-up, and nothing claims a
 * number the database cannot produce; the sections that would need a figure
 * or a quote we do not have are absent rather than filled.
 *
 * It is its own chunk, reached only when the session is anonymous, so a
 * signed-in user never downloads GSAP or a single one of these photographs.
 * The app shell is deliberately absent: this page has its own bar, and the
 * rail belongs to people with projects in it.
 */
export function LandingPage(): React.JSX.Element {
  const [below, setBelow] = useState(false)

  useEffect(() => {
    const title = document.title
    document.title = 'Wedding Venue Studio — see the wedding before it happens'

    // After the hero has painted, not before: two frames, or the load event,
    // whichever the browser reaches first.
    let frame = 0
    const arm = (): void => {
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => setBelow(true))
      })
    }
    if (document.readyState === 'complete') arm()
    else window.addEventListener('load', arm, { once: true })

    return () => {
      document.title = title
      cancelAnimationFrame(frame)
      window.removeEventListener('load', arm)
    }
  }, [])

  return (
    <div className="min-h-full bg-ink-950 text-slate-200">
      <LandingNav />
      <main>
        <Hero />
        {below ? (
          <Suspense fallback={null}>
            <BelowTheFold />
          </Suspense>
        ) : null}
      </main>
    </div>
  )
}
