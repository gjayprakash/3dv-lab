import { useRef } from 'react'
import { useGSAP } from '@gsap/react'
import { AUDIENCE, INDIA } from './copy'
import { reveal } from './motion'

/**
 * The two quiet sections: what makes this built for Indian weddings, and who
 * it is for.
 *
 * Same card, twice, because they are the same kind of claim — short, checkable
 * and unillustrated. The research is emphatic that decoration for its own sake
 * is out; after four screens of photographs, the differentiation reads better
 * calm than loud.
 */
export function Cards(): React.JSX.Element {
  const root = useRef<HTMLDivElement>(null)

  useGSAP(
    () => {
      reveal('[data-card]', { trigger: root.current ?? undefined, stagger: 0.07 })
    },
    { scope: root },
  )

  return (
    <div ref={root}>
      <section className="px-5 py-20 sm:px-8 sm:py-24">
        <div className="mx-auto max-w-6xl">
          <h2 className="font-display text-[clamp(1.6rem,3.6vw,2.4rem)] tracking-tight text-slate-100">{INDIA.title}</h2>
          <ul className="mt-9 grid gap-4 md:grid-cols-3">
            {INDIA.cards.map((card) => (
              <li key={card.title} data-card className="rounded-2xl border border-ink-700 bg-ink-900 p-6">
                <h3 className="font-display text-[17px] tracking-tight text-slate-100">{card.title}</h3>
                <p className="mt-2 text-[13.5px] leading-relaxed text-slate-400">{card.body}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="px-5 pb-20 sm:px-8 sm:pb-24">
        <div className="mx-auto max-w-6xl">
          <h2 className="font-display text-[clamp(1.4rem,3vw,2rem)] tracking-tight text-slate-100">{AUDIENCE.title}</h2>
          <ul className="mt-7 grid gap-4 md:grid-cols-3">
            {AUDIENCE.cards.map((card) => (
              <li key={card.title} data-card className="rounded-2xl border border-ink-800 bg-ink-900/50 p-5">
                <h3 className="text-[14px] font-semibold tracking-tight text-accent">{card.title}</h3>
                <p className="mt-1.5 text-[13.5px] leading-relaxed text-slate-400">{card.body}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>
    </div>
  )
}
