import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { ArrowLeft, ArrowRight, Check, X } from 'lucide-react'
import { TOURS } from './steps'
import type { Placement, TourStep } from './steps'
import { useTourStore } from './useTourStore'

/** Breathing room between the element and its spotlight ring. */
const RING_PAD = 6
/** Gap between the ring and the card. */
const CARD_GAP = 14
const CARD_WIDTH = 312
/** The card never touches the viewport edge. */
const VIEWPORT_PAD = 12

interface Rect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

const sameRect = (a: Rect | null, b: Rect | null): boolean =>
  a === b || (a !== null && b !== null && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height)

function elementFor(step: TourStep): HTMLElement | null {
  if (!step.target) return null
  return document.querySelector<HTMLElement>(`[data-tour="${step.target}"]`)
}

/**
 * Where the card goes: the step's preference if it fits, otherwise the first
 * side with room, otherwise below. Measured against the viewport so a step
 * near an edge is never cut off.
 */
function placeCard(ring: Rect, preferred: Placement | undefined, cardHeight: number): { style: CSSProperties; placement: Placement } {
  const vw = window.innerWidth
  const vh = window.innerHeight
  const fits: Record<Placement, boolean> = {
    right: ring.x + ring.width + CARD_GAP + CARD_WIDTH <= vw - VIEWPORT_PAD,
    left: ring.x - CARD_GAP - CARD_WIDTH >= VIEWPORT_PAD,
    bottom: ring.y + ring.height + CARD_GAP + cardHeight <= vh - VIEWPORT_PAD,
    top: ring.y - CARD_GAP - cardHeight >= VIEWPORT_PAD,
  }
  const order: Placement[] = preferred ? [preferred, 'right', 'bottom', 'left', 'top'] : ['right', 'bottom', 'left', 'top']
  const placement = order.find((side) => fits[side]) ?? 'bottom'

  const clampY = (y: number): number => Math.min(Math.max(y, VIEWPORT_PAD), vh - cardHeight - VIEWPORT_PAD)
  const clampX = (x: number): number => Math.min(Math.max(x, VIEWPORT_PAD), vw - CARD_WIDTH - VIEWPORT_PAD)
  switch (placement) {
    case 'right':
      return { placement, style: { left: ring.x + ring.width + CARD_GAP, top: clampY(ring.y) } }
    case 'left':
      return { placement, style: { left: ring.x - CARD_GAP - CARD_WIDTH, top: clampY(ring.y) } }
    case 'top':
      return { placement, style: { left: clampX(ring.x), top: ring.y - CARD_GAP - cardHeight } }
    default:
      return { placement, style: { left: clampX(ring.x), top: ring.y + ring.height + CARD_GAP } }
  }
}

/**
 * The spotlight and its card.
 *
 * Mounted once in the shell and idle until a tour starts. The dimming is one
 * ring element with an enormous box-shadow — a single transition moves the
 * spotlight from step to step — and a full-screen catcher beneath it keeps
 * clicks off the page while the card has the floor. The element itself is
 * measured every frame while the tour runs: the sidebar's panels animate open,
 * and a spotlight that measured once would sit where the panel used to be.
 */
export function TourOverlay(): React.JSX.Element | null {
  const active = useTourStore((state) => state.active)
  const stepIndex = useTourStore((state) => state.step)
  const next = useTourStore((state) => state.next)
  const back = useTourStore((state) => state.back)
  const skip = useTourStore((state) => state.skip)

  const tour = active ? TOURS[active] : null
  const step = tour?.steps[stepIndex] ?? null

  const [rect, setRect] = useState<Rect | null>(null)
  const [cardHeight, setCardHeight] = useState(180)
  const cardRef = useRef<HTMLDivElement>(null)
  const nextRef = useRef<HTMLButtonElement>(null)
  const titleId = useId()
  const bodyId = useId()

  // Bring the element into view, then follow it.
  useLayoutEffect(() => {
    if (!step) {
      setRect(null)
      return
    }
    const element = elementFor(step)
    element?.scrollIntoView({ block: 'nearest', inline: 'nearest' })

    let frame = 0
    const measure = (): void => {
      const target = elementFor(step)
      const box = target?.getBoundingClientRect()
      const nextRect: Rect | null =
        box && box.width > 0 && box.height > 0
          ? { x: box.left - RING_PAD, y: box.top - RING_PAD, width: box.width + RING_PAD * 2, height: box.height + RING_PAD * 2 }
          : null
      setRect((current) => (sameRect(current, nextRect) ? current : nextRect))
      frame = window.requestAnimationFrame(measure)
    }
    measure()
    return () => window.cancelAnimationFrame(frame)
  }, [step])

  useLayoutEffect(() => {
    const height = cardRef.current?.getBoundingClientRect().height
    if (height && height !== cardHeight) setCardHeight(height)
  })

  // The keyboard drives it too, and focus lands on the way forward.
  useEffect(() => {
    if (!step) return
    nextRef.current?.focus()
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') skip()
      else if (event.key === 'ArrowRight' || event.key === 'Enter') next()
      else if (event.key === 'ArrowLeft') back()
      else return
      event.preventDefault()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [step, next, back, skip])

  if (!tour || !step) return null

  const total = tour.steps.length
  const last = stepIndex === total - 1
  const spotlight = step.target ? rect : null
  const card = spotlight
    ? placeCard(spotlight, step.placement, cardHeight)
    : { placement: 'bottom' as Placement, style: { left: '50%', top: '50%', transform: 'translate(-50%, -50%)' } }

  return (
    <div className="fixed inset-0 z-50" aria-live="polite">
      {/* Catches every click the page would otherwise get. */}
      <div className="absolute inset-0" onClick={skip} aria-hidden="true" />

      {spotlight ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute rounded-xl border border-amber-400/70 shadow-[0_0_0_9999px_rgba(13,16,20,0.74)] transition-all duration-300 ease-out"
          style={{ left: spotlight.x, top: spotlight.y, width: spotlight.width, height: spotlight.height }}
        />
      ) : (
        <div aria-hidden="true" className="anim-fade pointer-events-none absolute inset-0 bg-ink-950/75" />
      )}

      <div
        ref={cardRef}
        key={`${tour.id}-${stepIndex}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        className="anim-pop absolute flex flex-col gap-3 rounded-xl border border-ink-600 bg-ink-850 p-4 shadow-2xl shadow-black/50"
        style={{ width: CARD_WIDTH, ...card.style }}
      >
        <div className="flex items-start justify-between gap-3">
          <p className="text-[10.5px] tracking-wider text-amber-400/90 uppercase">
            {tour.name} · {stepIndex + 1} of {total}
          </p>
          <button
            type="button"
            onClick={skip}
            title="Skip the tour (Esc)"
            aria-label="Skip the tour"
            className="-mt-1 -mr-1 rounded-md p-1 text-slate-500 transition-colors hover:bg-ink-800 hover:text-slate-200"
          >
            <X size={14} />
          </button>
        </div>

        <div>
          <h2 id={titleId} className="font-display text-[18px] leading-snug text-slate-50">
            {step.title}
          </h2>
          <p id={bodyId} className="mt-1.5 text-[12.5px] leading-relaxed text-slate-300">
            {step.body}
          </p>
        </div>

        {/* Progress as a bar, not dots: eight steps of dots read as a code. */}
        <div className="h-0.5 w-full overflow-hidden rounded-full bg-ink-700" aria-hidden="true">
          <div
            className="h-full rounded-full bg-amber-400 transition-all duration-300 ease-out"
            style={{ width: `${((stepIndex + 1) / total) * 100}%` }}
          />
        </div>

        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={skip}
            className="text-[12px] text-slate-500 transition-colors hover:text-slate-200"
          >
            Skip tour
          </button>
          <div className="flex items-center gap-1.5">
            {stepIndex > 0 ? (
              <button
                type="button"
                onClick={back}
                className="flex items-center gap-1 rounded-md border border-ink-600 px-2.5 py-1.5 text-[12px] text-slate-300 transition-colors hover:border-slate-500 hover:text-slate-100"
              >
                <ArrowLeft size={13} /> Back
              </button>
            ) : null}
            <button
              ref={nextRef}
              type="button"
              onClick={next}
              className="flex items-center gap-1.5 rounded-md bg-amber-400 px-3 py-1.5 text-[12px] font-semibold text-ink-950 transition-all duration-200 hover:bg-amber-300 focus:outline-none focus:ring-2 focus:ring-amber-400/40 active:scale-[0.97]"
            >
              {last ? (
                <>
                  Done <Check size={13} />
                </>
              ) : (
                <>
                  Next <ArrowRight size={13} />
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
