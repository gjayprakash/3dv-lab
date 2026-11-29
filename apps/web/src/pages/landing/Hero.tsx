import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, Play } from 'lucide-react'
import { CompareSlider } from '../../components/ui/CompareSlider'
import { prefersReducedMotion } from '../../utils/motion'
import { HERO } from './copy'
import { pictureUrl } from './Picture'

/** Where the divider comes to rest: enough dressed venue to read, enough bare to compare. */
const SETTLE = 0.55
/** How long the sweep takes once the page has painted. */
const SWEEP_MS = 2200
/** The hero frame is the viewport less its gutters, capped by the page's own max width. */
const HERO_SLOT = 0.92

/**
 * The first screen: the product doing the thing.
 *
 * The visitor's own question is "what would my hall look like", and the
 * fastest honest answer is the same photograph twice with a line between
 * them. So the hero is not a picture of the app, it is the app's own
 * `CompareSlider` holding a real venue and the look Visualise made from it.
 *
 * Nothing here imports GSAP, on purpose. Everything above the fold has to be
 * on screen before an animation library has finished parsing, so the
 * headline's stagger is a CSS keyframe with a delay per word and the sweep is
 * one `requestAnimationFrame` loop over a cubic ease — the same shape as
 * `--ease-soft`. GSAP arrives with the sections below the fold, which is
 * where the scrolling story actually needs it.
 *
 * The two photographs are the page's largest paint, so `index.html` preloads
 * exactly the files the slider asks for at this viewport, and the sweep waits
 * for `load` rather than mount. The sweep is also the one piece of motion
 * here that demonstrates something: it shows what the control does, then
 * leaves it somewhere useful for the visitor to take over.
 */
export function Hero(): React.JSX.Element {
  const still = prefersReducedMotion()
  const [fraction, setFraction] = useState(still ? SETTLE : 0)
  const touched = useRef(false)

  useEffect(() => {
    if (still) return
    let frame = 0
    let timer = 0
    let stopped = false

    const sweep = (): void => {
      const began = performance.now()
      const tick = (now: number): void => {
        if (stopped || touched.current) return
        const t = Math.min(1, (now - began) / SWEEP_MS)
        // The same shape as --ease-soft: quick away, long settle.
        setFraction((1 - (1 - t) ** 3) * SETTLE)
        if (t < 1) frame = requestAnimationFrame(tick)
      }
      frame = requestAnimationFrame(tick)
    }

    const start = (): void => {
      timer = window.setTimeout(() => {
        if (!stopped && !touched.current) sweep()
      }, 350)
    }
    if (document.readyState === 'complete') start()
    else window.addEventListener('load', start, { once: true })

    return () => {
      stopped = true
      window.clearTimeout(timer)
      cancelAnimationFrame(frame)
      window.removeEventListener('load', start)
    }
  }, [still])

  const words = HERO.headline.split(' ')

  return (
    <section id="top" className="relative overflow-hidden px-5 pb-16 pt-28 sm:px-8 sm:pb-24 sm:pt-36">
      {/* One warm wash behind the fold, the same gesture as the sign-in panel. */}
      <div aria-hidden className="pointer-events-none absolute inset-x-0 -top-40 h-[520px] bg-[radial-gradient(60%_60%_at_50%_0%,rgba(224,182,74,0.13),transparent_70%)]" />

      <div className="relative mx-auto max-w-5xl text-center">
        <h1 className="font-display text-[clamp(2.1rem,6.2vw,4rem)] leading-[1.06] tracking-tight text-slate-50">
          {words.map((word, index) => (
            <span key={`${word}-${index}`} className="anim-rise inline-block" style={{ animationDelay: `${index * 45}ms` }}>
              {word}
              {index < words.length - 1 ? ' ' : ''}
            </span>
          ))}
        </h1>

        <p className="anim-fade mx-auto mt-6 max-w-2xl text-[15.5px] leading-relaxed text-slate-400 sm:text-[17px]" style={{ animationDelay: '260ms' }}>
          {HERO.sub}
        </p>

        <div className="anim-fade mt-8 flex flex-wrap items-center justify-center gap-3" style={{ animationDelay: '340ms' }}>
          <Link
            to="/signup"
            className="group flex items-center gap-2 rounded-xl bg-accent px-6 py-3 text-[15px] font-semibold text-ink-950 transition-transform duration-150 [transition-timing-function:var(--ease-spring)] hover:scale-[1.03]"
          >
            {HERO.cta}
            <ArrowRight size={16} className="transition-transform duration-200 group-hover:translate-x-0.5" />
          </Link>
          <a
            href="#walkthrough"
            className="flex items-center gap-2 rounded-xl border border-ink-700 px-6 py-3 text-[15px] text-slate-300 transition-colors hover:border-ink-600 hover:text-slate-100"
          >
            <Play size={15} /> {HERO.secondary}
          </a>
        </div>

        <p className="anim-fade mt-4 text-[12.5px] text-slate-400" style={{ animationDelay: '420ms' }}>
          {HERO.reassurance}
        </p>
      </div>

      <div className="relative mx-auto mt-12 max-w-6xl sm:mt-16">
        <div
          className="relative aspect-[3/2] overflow-hidden rounded-2xl border border-ink-700 shadow-[0_30px_80px_-30px_rgba(0,0,0,0.9)]"
          onPointerDown={() => {
            touched.current = true
          }}
        >
          <CompareSlider
            before={{ url: pictureUrl('lawn-bare', HERO_SLOT), alt: 'A bare lawn venue, photographed in daylight' }}
            after={{ url: pictureUrl('lawn-maroon', HERO_SLOT), alt: 'The same lawn dressed for a reception in maroon and gold, at night' }}
            labels={[HERO.beforeLabel, HERO.afterLabel]}
            fraction={fraction}
            onFraction={(next) => {
              touched.current = true
              setFraction(next)
            }}
            className="h-full w-full"
          />
        </div>
      </div>
    </section>
  )
}
