import { useEffect } from 'react'
import type { CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { Check, FileText, LoaderCircle, Sparkles, TriangleAlert, X } from 'lucide-react'
import type { FloorPlanSummary } from '@venue/shared'
import { useFloorPlansStore } from '../../store/useFloorPlansStore'
import { FloorPlanDropzone } from './FloorPlanDropzone'

export interface FloorPlanPickerProps {
  readonly open: boolean
  readonly selectedId: string | null
  /**
   * Whether there is a plan to clear.
   *
   * Separate from `selectedId` because a venue saved before the library exists
   * has walls but no library id — it still has a plan the user can remove.
   */
  readonly canClear: boolean
  readonly onSelect: (id: string) => void
  readonly onClear: () => void
  readonly onClose: () => void
}

/**
 * Modal for choosing a floor plan from the user's library.
 *
 * Rendered through a portal so the 3D canvas and the sidebar's own stacking and
 * overflow cannot clip it.
 */
export function FloorPlanPicker({
  open,
  selectedId,
  canClear,
  onSelect,
  onClear,
  onClose,
}: FloorPlanPickerProps): React.JSX.Element | null {
  const items = useFloorPlansStore((state) => state.items)
  const status = useFloorPlansStore((state) => state.status)
  const error = useFloorPlansStore((state) => state.error)
  const load = useFloorPlansStore((state) => state.load)

  useEffect(() => {
    if (open) void load()
  }, [open, load])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  if (!open) return null

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Choose a floor plan"
      className="fixed inset-0 z-50 flex items-center justify-center p-6"
    >
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="anim-fade absolute inset-0 cursor-default bg-black/70 backdrop-blur-sm"
      />

      <div className="anim-pop relative flex max-h-[82vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-ink-700 bg-ink-900 shadow-2xl">
        <header className="flex items-center gap-3 border-b border-ink-700 px-5 py-3.5">
          <FileText size={16} className="text-amber-400" />
          <div className="flex-1">
            <h2 className="text-[14px] font-semibold text-slate-100">Choose a floor plan</h2>
            <p className="text-[11.5px] text-slate-500">
              Its walls become the venue you decorate.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-md p-1.5 text-slate-500 transition-all duration-150 hover:rotate-90 hover:bg-ink-800 hover:text-slate-200"
          >
            <X size={16} />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          {error ? (
            <p className="mb-4 flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-[12px] text-red-200">
              <TriangleAlert size={14} className="mt-px shrink-0" /> {error}
            </p>
          ) : null}

          {status === 'loading' && items.length === 0 ? (
            <p className="flex items-center gap-2 py-8 text-[13px] text-slate-500">
              <LoaderCircle size={16} className="animate-spin" /> Loading your floor plans…
            </p>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-3">
            {items.map((plan, index) => (
              <PlanCard
                key={plan.id}
                index={index}
                plan={plan}
                selected={plan.id === selectedId}
                onSelect={() => onSelect(plan.id)}
              />
            ))}
          </div>

          {/* Uploading from here avoids sending someone out of the studio
              mid-edit just to add a plan. Its own row, not a grid cell: the
              reading is reviewed here before it is saved, and that needs width. */}
          <div className="mt-4">
            <FloorPlanDropzone compact onUploaded={(plan) => onSelect(plan.id)} />
          </div>
        </div>

        <footer className="flex items-center justify-between gap-3 border-t border-ink-700 px-5 py-3">
          <button
            type="button"
            onClick={onClear}
            disabled={!canClear}
            className="text-[12px] text-slate-400 transition hover:text-slate-200 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Clear the plan
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-ink-700 px-3.5 py-1.5 text-[12.5px] text-slate-300 hover:border-slate-500"
          >
            Done
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  )
}

function PlanCard({
  plan,
  index,
  selected,
  onSelect,
}: {
  readonly plan: FloorPlanSummary
  readonly index: number
  readonly selected: boolean
  readonly onSelect: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      style={{ '--i': index } as CSSProperties}
      className={`anim-rise anim-stagger group flex flex-col overflow-hidden rounded-xl border text-left transition-all duration-200 hover:-translate-y-0.5 active:scale-[0.99] ${
        selected
          ? 'border-amber-400 ring-2 ring-amber-400/30'
          : 'border-ink-700 hover:border-amber-400/50'
      }`}
    >
      <div className="relative aspect-[4/3] bg-ink-950">
        <img
          src={plan.thumbnail}
          alt=""
          className="h-full w-full object-contain p-1.5"
          loading="lazy"
        />
        {selected ? (
          <span className="anim-pop absolute top-2 right-2 flex h-6 w-6 items-center justify-center rounded-full bg-amber-400 text-ink-950 shadow-lg">
            <Check size={13} />
          </span>
        ) : null}
        {plan.cleanedWithAi ? (
          <span
            title="Cleaned by the drafter; the parser's own reading is kept"
            className="absolute top-2 left-2 flex items-center gap-1 rounded-md bg-ink-950/85 px-1.5 py-0.5 text-[10px] font-medium text-amber-300 backdrop-blur"
          >
            <Sparkles size={9} /> AI cleaned
          </span>
        ) : null}
      </div>

      <div className="flex flex-col gap-1 border-t border-ink-700 p-2.5">
        <span className="truncate text-[12px] font-medium text-slate-100">{plan.name}</span>
        <span className="font-mono text-[10.5px] text-slate-500">
          {plan.wallCount} walls · {plan.width.toFixed(1)} x {plan.depth.toFixed(1)} m
        </span>
      </div>
    </button>
  )
}
