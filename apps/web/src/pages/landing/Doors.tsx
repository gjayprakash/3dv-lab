import { useRef } from 'react'
import { Link } from 'react-router-dom'
import { useGSAP } from '@gsap/react'
import { ArrowUpRight } from 'lucide-react'
import { DOORS } from './copy'
import { reveal } from './motion'
import { Picture } from './Picture'
import type { PictureName } from './pictures'

/** Each door's picture, in the order the copy lists them. */
const SHOTS: readonly { readonly name: PictureName; readonly alt: string }[] = [
  { name: 'lawn-crystal', alt: 'A lawn dressed for a reception with crystal chandeliers over round tables' },
  { name: 'lawn-lanterns', alt: 'The same lawn under hanging lanterns, with long tables and lounge seating' },
  { name: 'hall-dressed', alt: 'A marble ballroom dressed with greenery, drapes and candlelit tables' },
]

/**
 * The three ways in, as three pictures.
 *
 * The research's bento, with the tiles doing the talking: each is a real
 * output of the part of the product it names, so the section is an argument
 * rather than a menu. The whole tile is the link, because a card with one
 * small arrow to aim at is a card most people miss.
 */
export function Doors(): React.JSX.Element {
  const root = useRef<HTMLElement>(null)

  useGSAP(
    () => {
      reveal('[data-door]', { trigger: root.current ?? undefined, stagger: 0.09 })
    },
    { scope: root },
  )

  return (
    <section ref={root} id="product" className="scroll-mt-20 px-5 py-20 sm:px-8 sm:py-28">
      <div className="mx-auto max-w-6xl">
        <h2 className="font-display text-[clamp(1.6rem,3.6vw,2.4rem)] tracking-tight text-slate-100">{DOORS.title}</h2>

        <ul className="mt-10 grid gap-5 md:grid-cols-3">
          {DOORS.items.map((item, index) => {
            const shot = SHOTS[index]
            return (
              <li key={item.title} data-door>
                <Link
                  to="/signup"
                  className="group flex h-full flex-col overflow-hidden rounded-2xl border border-ink-700 bg-ink-900 transition-colors duration-200 hover:border-ink-600"
                >
                  <div className="aspect-[3/2] overflow-hidden bg-ink-850">
                    {shot ? (
                      <Picture
                        name={shot.name}
                        alt={shot.alt}
                        sizes="(min-width: 768px) 33vw, 100vw"
                        className="h-full w-full object-cover transition-transform duration-500 [transition-timing-function:var(--ease-soft)] group-hover:scale-[1.04]"
                      />
                    ) : null}
                  </div>
                  <div className="flex flex-1 flex-col gap-2 p-5">
                    <h3 className="font-display text-[17px] leading-snug tracking-tight text-slate-100">{item.title}</h3>
                    <p className="text-[13.5px] leading-relaxed text-slate-400">{item.body}</p>
                    <span className="mt-auto flex items-center gap-1 pt-3 text-[13px] font-medium text-accent">
                      Try it
                      <ArrowUpRight size={14} className="transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                    </span>
                  </div>
                </Link>
              </li>
            )
          })}
        </ul>
      </div>
    </section>
  )
}
