import { useEffect, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import type { AreaKind, EventFunction } from '@venue/shared'
import { AREA_KINDS, EVENT_FUNCTIONS } from '@venue/shared'
import { ChipRow } from './ChipRow'

const label = (value: string): string => value.charAt(0).toUpperCase() + value.slice(1)

/**
 * "Reception · Hall ▾": the two answers a run needs, folded into one control.
 *
 * Both rows of chips would take a bar of their own; on the canvas the photo
 * is what deserves the room. The control shows the current answers and opens
 * the chips only when they are being changed — which, with defaults remembered
 * per canvas and a preset able to set the function, is not often.
 */
export function FunctionAreaControl({
  eventFunction,
  areaKind,
  onChange,
  disabled = false,
  up = false,
}: {
  readonly eventFunction: EventFunction
  readonly areaKind: AreaKind
  readonly onChange: (patch: { eventFunction?: EventFunction; areaKind?: AreaKind }) => void
  readonly disabled?: boolean
  /** Open above the button — for a bar along the bottom of a phone. */
  readonly up?: boolean
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent): void => {
      if (root.current && !root.current.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-haspopup="dialog"
        disabled={disabled}
        title="What the room is being dressed for"
        className="flex min-h-[44px] items-center gap-1.5 rounded-lg border border-ink-700 px-3 text-[12.5px] text-slate-200 transition hover:border-amber-400/50 disabled:opacity-50 md:min-h-[32px] md:text-[12px]"
      >
        {label(eventFunction)} <span className="text-slate-600">·</span> {label(areaKind)}
        <ChevronDown size={13} className={`text-slate-500 transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
      </button>

      {open ? (
        <div
          role="dialog"
          aria-label="Function and area"
          className={`anim-pop absolute right-0 z-40 flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-3 rounded-xl border border-ink-700 bg-ink-900 p-3 shadow-2xl ${up ? 'bottom-full mb-2' : 'top-full mt-2'}`}
        >
          <div className="flex flex-col gap-1.5">
            <span className="text-[10.5px] font-semibold tracking-wider text-slate-500 uppercase">Function</span>
            <ChipRow label="Function" options={EVENT_FUNCTIONS.map((id) => ({ id, label: label(id) }))} value={eventFunction} onChange={(eventFunction) => onChange({ eventFunction })} />
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-[10.5px] font-semibold tracking-wider text-slate-500 uppercase">Area</span>
            <ChipRow label="Area" options={AREA_KINDS.map((id) => ({ id, label: label(id) }))} value={areaKind} onChange={(areaKind) => onChange({ areaKind })} />
          </div>
        </div>
      ) : null}
    </div>
  )
}
