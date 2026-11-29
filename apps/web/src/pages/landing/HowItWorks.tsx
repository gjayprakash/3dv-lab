import { useRef, useState } from 'react'
import { useGSAP } from '@gsap/react'
import { gsap } from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import { HOW } from './copy'
import { DESKTOP, reveal, still } from './motion'
import { Picture, hasPicture } from './Picture'

/**
 * One screen of the real app per step, in the order the steps are told.
 *
 * These are captures of the signed-in product, which only a person with an
 * account can take. Until they are supplied the section is the same four
 * beats without the screen beside them — the story still reads, and a
 * placeholder would be the one thing worse than no picture.
 */
const SHOTS: readonly { readonly name: string; readonly alt: string }[] = [
  { name: 'step-upload', alt: 'The visualiser with a venue photograph just uploaded' },
  { name: 'step-theme', alt: 'The theme rail, with the couple’s mood board selected' },
  { name: 'step-generate', alt: 'The generate button showing what the render will cost' },
  { name: 'step-result', alt: 'The finished look beside the original photograph, with the compare slider' },
]

/**
 * The section that sells: four beats, each one a screen of the real app.
 *
 * Scroll is the narrative. On a wide screen the column of steps stays put
 * while the visitor scrolls through it, the screen beside it cross-dissolves
 * from one real capture to the next, and a hairline fills down the left to
 * show how far through the story they are. Nothing is illustrated — every
 * frame is the product, which is the only thing that earns a pinned section.
 *
 * On a phone, and wherever motion is reduced, none of that happens: four
 * blocks in order, the way the browser intended. And with no captures to
 * show, nothing pins either: pinning an empty frame is theatre.
 */
export function HowItWorks(): React.JSX.Element {
  const root = useRef<HTMLElement>(null)
  const [active, setActive] = useState(0)
  const shots = SHOTS.filter((shot) => hasPicture(shot.name))
  const screens = shots.length === SHOTS.length

  useGSAP(
    () => {
      if (still()) return
      const context = gsap.matchMedia()
      if (screens) {
        context.add(DESKTOP, () => {
          const steps = HOW.steps.length
          ScrollTrigger.create({
            trigger: '[data-how-pin]',
            start: 'top top',
            end: () => `+=${window.innerHeight * (steps - 0.35)}`,
            pin: true,
            scrub: true,
            onUpdate: (self) => {
              setActive(Math.min(steps - 1, Math.floor(self.progress * steps)))
              gsap.set('[data-how-progress]', { scaleY: self.progress })
            },
          })
        })
      }
      reveal('[data-how-card]', { trigger: root.current ?? undefined, stagger: 0.1 })
      return () => context.revert()
    },
    { scope: root, dependencies: [screens] },
  )

  const steps = (
    <ol className={screens ? 'mt-8 flex flex-col gap-7' : 'mt-9 grid gap-5 sm:grid-cols-2'}>
      {HOW.steps.map((step, index) => (
        <li
          key={step.n}
          data-how-card={screens ? undefined : true}
          aria-current={screens && index === active ? 'step' : undefined}
          className={
            screens
              ? 'transition-opacity duration-500 [transition-timing-function:var(--ease-soft)]'
              : 'rounded-2xl border border-ink-700 bg-ink-900 p-6'
          }
          style={screens ? { opacity: index === active ? 1 : 0.32 } : undefined}
        >
          <p className="font-display text-[13px] tracking-[0.2em] text-accent">{step.n}</p>
          <h3 className="mt-1.5 font-display text-[19px] tracking-tight text-slate-100 sm:text-[20px]">{step.title}</h3>
          <p className="mt-1.5 max-w-sm text-[14px] leading-relaxed text-slate-400">{step.body}</p>
        </li>
      ))}
    </ol>
  )

  if (!screens) {
    return (
      <section ref={root} id="how" className="scroll-mt-20 border-y border-ink-800 bg-ink-900/40 px-5 py-20 sm:px-8 sm:py-28">
        <div className="mx-auto max-w-6xl">
          <h2 className="font-display text-[clamp(1.6rem,3.6vw,2.4rem)] tracking-tight text-slate-100">{HOW.title}</h2>
          {steps}
        </div>
      </section>
    )
  }

  return (
    <section ref={root} id="how" className="scroll-mt-20 border-y border-ink-800 bg-ink-900/40">
      <div data-how-pin className="hidden md:block">
        <div className="mx-auto flex min-h-screen max-w-6xl items-center gap-14 px-8 py-20">
          <div className="relative w-[38%] shrink-0 pl-6">
            <div aria-hidden className="absolute left-0 top-1 h-full w-px bg-ink-700">
              <div data-how-progress className="h-full w-px origin-top scale-y-0 bg-accent" />
            </div>
            <h2 className="font-display text-[clamp(1.6rem,3.2vw,2.3rem)] tracking-tight text-slate-100">{HOW.title}</h2>
            {steps}
          </div>

          <div className="relative aspect-[16/10] flex-1 overflow-hidden rounded-2xl border border-ink-700 bg-ink-950 shadow-[0_30px_80px_-40px_rgba(0,0,0,0.9)]">
            {shots.map((shot, index) => (
              <div
                key={shot.name}
                className="absolute inset-0 transition-opacity duration-500 [transition-timing-function:var(--ease-soft)]"
                style={{ opacity: index === active ? 1 : 0 }}
                aria-hidden={index !== active}
              >
                <Picture name={shot.name} alt={shot.alt} sizes="62vw" className="h-full w-full object-cover object-top" />
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="px-5 py-20 md:hidden">
        <h2 className="font-display text-[clamp(1.6rem,6vw,2rem)] tracking-tight text-slate-100">{HOW.title}</h2>
        <ol className="mt-8 flex flex-col gap-10">
          {HOW.steps.map((step, index) => {
            const shot = shots[index]
            return (
              <li key={step.n} data-how-card>
                <p className="font-display text-[12px] tracking-[0.2em] text-accent">{step.n}</p>
                <h3 className="mt-1.5 font-display text-[19px] tracking-tight text-slate-100">{step.title}</h3>
                <p className="mt-1.5 text-[14px] leading-relaxed text-slate-400">{step.body}</p>
                {shot ? (
                  <div className="mt-4 overflow-hidden rounded-xl border border-ink-700 bg-ink-950">
                    <Picture name={shot.name} alt={shot.alt} sizes="100vw" className="w-full" />
                  </div>
                ) : null}
              </li>
            )
          })}
        </ol>
      </div>
    </section>
  )
}
