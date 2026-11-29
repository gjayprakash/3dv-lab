import { useEffect, useRef, useState } from 'react'
import { useGSAP } from '@gsap/react'
import { CompareSlider } from '../../components/ui/CompareSlider'
import { LOOKS, VIDEO } from './copy'
import { reveal, still } from './motion'
import { Picture, pictureUrl } from './Picture'
import type { PictureName } from './pictures'

/**
 * Five looks on one lawn, each from a different mood board.
 *
 * All five came out of the product on the same photograph, so the row is a
 * proof rather than a gallery: the walls do not move between them, only the
 * wedding does.
 */
const LOOKS_ON_THE_LAWN: readonly { readonly name: PictureName; readonly label: string; readonly alt: string }[] = [
  { name: 'lawn-maroon', label: 'Maroon & gold', alt: 'The lawn dressed in maroon and gold with chandeliers over round tables' },
  { name: 'lawn-crystal', label: 'Crystal & ivory', alt: 'The lawn dressed with crystal candelabra and ivory linen' },
  { name: 'lawn-lanterns', label: 'Lanterns', alt: 'The lawn under hanging lanterns with long candlelit tables' },
  { name: 'lawn-ivory', label: 'Ivory & greenery', alt: 'The lawn dressed in ivory and greenery with lounge seating' },
  { name: 'lawn-garden', label: 'Garden bar', alt: 'The lawn dressed with a garden bar, lounge sofas and a floral arch' },
]

/** How long a swap takes; long enough to read as a change, short enough to feel like a control. */
const CROSSFADE_MS = 420
/** The slider fills the content column, which is the viewport less its gutters. */
const LOOK_SLOT = 0.92

export function Looks(): React.JSX.Element {
  const root = useRef<HTMLElement>(null)
  const [chosen, setChosen] = useState(0)
  const [fraction, setFraction] = useState(0.5)

  useGSAP(
    () => {
      reveal('[data-looks-reveal]', { trigger: root.current ?? undefined, stagger: 0.08 })
    },
    { scope: root },
  )

  const look = LOOKS_ON_THE_LAWN[chosen] ?? LOOKS_ON_THE_LAWN[0]!

  return (
    <section ref={root} className="px-5 py-20 sm:px-8 sm:py-28">
      <div className="mx-auto max-w-6xl">
        <div data-looks-reveal className="max-w-2xl">
          <h2 className="font-display text-[clamp(1.6rem,3.6vw,2.4rem)] tracking-tight text-slate-100">{LOOKS.title}</h2>
          <p className="mt-3 text-[15px] leading-relaxed text-slate-400">{LOOKS.body}</p>
        </div>

        <div data-looks-reveal className="mt-9 overflow-hidden rounded-2xl border border-ink-700 shadow-[0_30px_80px_-40px_rgba(0,0,0,0.9)]">
          <div className="aspect-[3/2]">
            <CompareSlider
              key={look.name}
              before={{ url: pictureUrl('lawn-bare', LOOK_SLOT), alt: 'The bare lawn, photographed in daylight' }}
              after={{ url: pictureUrl(look.name, LOOK_SLOT), alt: look.alt }}
              labels={[LOOKS.beforeLabel, LOOKS.afterLabel]}
              fraction={fraction}
              onFraction={setFraction}
              className="h-full w-full"
            />
          </div>
        </div>

        <div data-looks-reveal className="mt-4 flex gap-2.5 overflow-x-auto pb-1" role="tablist" aria-label="Looks on this venue">
          {LOOKS_ON_THE_LAWN.map((entry, index) => (
            <button
              key={entry.name}
              type="button"
              role="tab"
              aria-selected={index === chosen}
              onClick={() => setChosen(index)}
              onMouseEnter={() => setChosen(index)}
              onFocus={() => setChosen(index)}
              className={`group shrink-0 overflow-hidden rounded-xl border text-left transition-colors duration-200 ${
                index === chosen ? 'border-accent' : 'border-ink-700 hover:border-ink-600'
              }`}
              style={{ transitionDuration: `${CROSSFADE_MS}ms` }}
            >
              <span className="block h-[52px] w-[80px] overflow-hidden sm:h-[62px] sm:w-[94px]">
                <Picture name={entry.name} alt="" sizes="94px" className="h-full w-full object-cover" />
              </span>
              <span className="block px-2 py-1.5 text-[11.5px] text-slate-300 group-aria-selected:text-slate-100">{entry.label}</span>
            </button>
          ))}
        </div>

        <p data-looks-reveal className="mt-4 text-[12.5px] text-slate-400">
          {LOOKS.caption}
        </p>

        <div id="walkthrough" className="mt-20 grid scroll-mt-20 items-center gap-10 md:grid-cols-[1fr_auto]">
          <div data-looks-reveal>
            <h2 className="font-display text-[clamp(1.5rem,3.2vw,2.1rem)] tracking-tight text-slate-100">{VIDEO.title}</h2>
            <p className="mt-3 max-w-md text-[15px] leading-relaxed text-slate-400">{VIDEO.body}</p>
            <p className="mt-4 text-[12.5px] text-slate-400">{VIDEO.caption}</p>
          </div>
          <div data-looks-reveal className="mx-auto">
            <PhoneFrame />
          </div>
        </div>
      </div>
    </section>
  )
}

/**
 * The walkthrough, in a phone, playing only while it is on screen.
 *
 * `preload="none"` and an `IntersectionObserver`: the film is a quarter of a
 * megabyte and most visitors never scroll this far, so it costs them nothing
 * until it is in front of them. The poster is the film's own first frame, at
 * the film's own shape, so the frame reserves its space exactly.
 */
function PhoneFrame(): React.JSX.Element {
  const video = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    const element = video.current
    if (!element) return
    if (still()) return
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) void element.play().catch(() => {})
        else element.pause()
      },
      { threshold: 0.4 },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  return (
    <div className="relative w-[248px] rounded-[2rem] border-[7px] border-ink-700 bg-ink-950 p-0 shadow-[0_30px_70px_-30px_rgba(0,0,0,0.9)] sm:w-[268px]">
      <video
        ref={video}
        className="block w-full rounded-[1.5rem]"
        width={540}
        height={960}
        poster="/landing/walk-poster-540.jpg"
        preload="none"
        muted
        loop
        playsInline
        controls={still()}
      >
        <source src="/landing/walkthrough.webm" type="video/webm" />
        <source src="/landing/walkthrough.mp4" type="video/mp4" />
      </video>
    </div>
  )
}
