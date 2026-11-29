import { useCallback, useEffect, useRef, useState } from 'react'
import { GripVertical, RotateCcw } from 'lucide-react'
import { clampFraction, fractionFromPointer, stepFraction, valueText } from '../../utils/compareSlider'

/** Two taps this close together, and this close in place, are a double-tap: back to the middle. */
const DOUBLE_TAP_MS = 320
const DOUBLE_TAP_PX = 24

/**
 * Two pictures in one frame, a divider between them.
 *
 * Both layers fill the same box with the same fit, and the top one is revealed
 * from the divider — never two pictures scaled on their own — so what is left
 * of the line and what is right of it are the same pixels of the same room.
 * That alignment is the whole argument: a pillar that does not move as the
 * line crosses it is what convinces a couple the render is their venue.
 *
 * The reveal is two transforms, not a clip: a window slides right and its
 * contents slide left by the same amount, so the picture stays put while the
 * window uncovers it. Transforms move on the compositor without repainting a
 * full-size photograph every frame, which clipping did — and that repaint,
 * with a layout read per move and blurred pills re-blurred over it, was the
 * lag between the finger and the line. The frame's box is read once when the
 * finger goes down, not on every move.
 *
 * The position belongs to the parent, so it survives a change of pictures and
 * a look can be compared at the same spot. While a finger is down, though, it
 * lives in a ref and is painted once per frame; React hears about it when the
 * finger lifts. Keys work on the handle: arrows step, Shift steps further,
 * Home and End go to the edges.
 */
export function CompareSlider({
  before,
  after,
  labels,
  fraction,
  onFraction,
  className = '',
}: {
  readonly before: { readonly url: string; readonly alt: string }
  readonly after: { readonly url: string; readonly alt: string }
  /** Left of the divider, right of the divider. */
  readonly labels: readonly [string, string]
  /** 0..1: how much of the width shows `before`. */
  readonly fraction: number
  readonly onFraction: (fraction: number) => void
  readonly className?: string
}): React.JSX.Element {
  const frame = useRef<HTMLDivElement>(null)
  const afterWindow = useRef<HTMLDivElement>(null)
  const afterInner = useRef<HTMLDivElement>(null)
  const dividerLayer = useRef<HTMLDivElement>(null)
  const handle = useRef<HTMLButtonElement>(null)
  /** The frame's box for the drag in progress; read once, on the way down. */
  const box = useRef<DOMRect | null>(null)
  const live = useRef(clampFraction(fraction))
  const raf = useRef<number | null>(null)
  const dragging = useRef(false)
  const lastDown = useRef<{ readonly at: number; readonly x: number } | null>(null)
  const [moved, setMoved] = useState(false)
  const [shown, setShown] = useState(clampFraction(fraction))

  /** One paint per animation frame, straight to the transforms: no state per pixel, no layout, no repaint. */
  const paint = useCallback(() => {
    if (raf.current !== null) return
    raf.current = requestAnimationFrame(() => {
      raf.current = null
      const percent = live.current * 100
      if (afterWindow.current) afterWindow.current.style.transform = `translateX(${percent}%)`
      if (afterInner.current) afterInner.current.style.transform = `translateX(${-percent}%)`
      if (dividerLayer.current) dividerLayer.current.style.transform = `translateX(${percent}%)`
    })
  }, [])

  // The parent's position is the truth between gestures.
  useEffect(() => {
    live.current = clampFraction(fraction)
    setShown(live.current)
    paint()
  }, [fraction, paint])

  // The pending frame goes with the component — and the guard is cleared with
  // it. A cancelled frame never runs its callback, so leaving the id in place
  // would make every later paint think a frame is already on the way and do
  // nothing; StrictMode's double-run of this effect in development did exactly
  // that, and the line then only moved when the finger lifted.
  useEffect(() => () => {
    if (raf.current !== null) cancelAnimationFrame(raf.current)
    raf.current = null
  }, [])

  const commit = (value: number): void => {
    live.current = clampFraction(value)
    setShown(live.current)
    paint()
    onFraction(live.current)
  }

  const moveTo = (clientX: number): void => {
    const rect = box.current ?? frame.current?.getBoundingClientRect()
    if (!rect) return
    live.current = fractionFromPointer(clientX, rect)
    paint()
  }

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
    // The reset button and the handle's own keyboard focus are not a drag.
    if ((event.target as HTMLElement).closest('[data-reset]')) return
    const now = Date.now()
    const previous = lastDown.current
    // A second tap on the same spot resets; a tap and then a drag from somewhere else is just a drag.
    if (previous && now - previous.at < DOUBLE_TAP_MS && Math.abs(event.clientX - previous.x) < DOUBLE_TAP_PX) {
      lastDown.current = null
      commit(0.5)
      return
    }
    lastDown.current = { at: now, x: event.clientX }
    box.current = event.currentTarget.getBoundingClientRect()
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // A pointer the browser has already let go of cannot be captured; the drag still works while it stays over the frame.
    }
    dragging.current = true
    if (!moved) setMoved(true)
    // A tap anywhere jumps the divider there; a drag carries on from it.
    moveTo(event.clientX)
  }

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (!dragging.current) return
    moveTo(event.clientX)
  }

  const endDrag = (): void => {
    if (!dragging.current) return
    dragging.current = false
    box.current = null
    commit(live.current)
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>): void => {
    const next = stepFraction(live.current, event.key, event.shiftKey)
    if (next === null) return
    // The page uses the same arrows to change looks; while the handle has focus they are ours.
    event.preventDefault()
    event.stopPropagation()
    if (!moved) setMoved(true)
    commit(next)
  }

  const percent = Math.round(shown * 100)

  return (
    <div
      ref={frame}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
      className={`relative h-full w-full cursor-ew-resize touch-none overflow-hidden select-none ${className}`}
    >
      <img src={before.url} alt={before.alt} draggable={false} className="pointer-events-none absolute inset-0 h-full w-full object-contain" />
      {/* The window slides right; what is inside slides left by the same amount, so the picture never moves. */}
      <div ref={afterWindow} className="absolute inset-0 overflow-hidden will-change-transform" style={{ transform: `translateX(${percent}%)` }}>
        <div ref={afterInner} className="absolute inset-0 will-change-transform" style={{ transform: `translateX(${-percent}%)` }}>
          <img src={after.url} alt={after.alt} draggable={false} className="pointer-events-none absolute inset-0 h-full w-full object-contain" />
        </div>
      </div>

      {/* The line, and on it the handle: a frame-wide layer moved by the same transform, so it stays on the seam. */}
      <div ref={dividerLayer} className="pointer-events-none absolute inset-0 will-change-transform" style={{ transform: `translateX(${percent}%)` }}>
        <div className="absolute inset-y-0 left-0 w-0.5 -translate-x-1/2 bg-white/85 shadow-[0_0_0_1px_rgba(0,0,0,0.35)]" />
        <button
          ref={handle}
          type="button"
          role="slider"
          aria-label={`Compare ${labels[0]} and ${labels[1]}`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          aria-valuetext={valueText(shown, labels)}
          aria-orientation="horizontal"
          tabIndex={0}
          onKeyDown={onKeyDown}
          className="pointer-events-auto absolute top-1/2 left-0 flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize items-center justify-center rounded-full border border-white/70 bg-ink-950/90 text-white shadow-lg outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
        >
          <GripVertical size={16} />
        </button>
      </div>

      {/* Soft labels either side, gone once the user has moved the line. */}
      <span className={`pointer-events-none absolute bottom-3 left-3 rounded-full border border-ink-700 bg-ink-900/90 px-2.5 py-1 text-[11.5px] text-slate-200 transition-opacity duration-500 ${moved ? 'opacity-0' : 'opacity-100'}`}>
        {labels[0]}
      </span>
      <span className={`pointer-events-none absolute right-3 bottom-3 rounded-full border border-ink-700 bg-ink-900/90 px-2.5 py-1 text-[11.5px] text-slate-200 transition-opacity duration-500 ${moved ? 'opacity-0' : 'opacity-100'}`}>
        {labels[1]}
      </span>

      {/* Which pair this is, and the way back to the middle. */}
      <span className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-ink-950/80 px-2 py-0.5 text-[10.5px] text-slate-300">
        {labels[0]} ↔ {labels[1]}
      </span>
      <button
        type="button"
        data-reset
        onClick={() => commit(0.5)}
        aria-label="Reset the divider to the middle"
        title="Back to 50% · double-tap the picture does the same"
        className="absolute top-3 right-3 flex h-9 w-9 items-center justify-center rounded-full border border-ink-700 bg-ink-900/90 text-slate-300 transition hover:border-amber-400/60 hover:text-slate-100"
      >
        <RotateCcw size={14} />
      </button>
    </div>
  )
}
