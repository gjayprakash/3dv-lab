import { useEffect } from 'react'
import type { CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { Check, Image, LoaderCircle, TriangleAlert, X } from 'lucide-react'
import type { MoodBoardSummary } from '@venue/shared'
import { useMoodBoardsStore } from '../../store/useMoodBoardsStore'
import { MoodBoardDropzone } from './MoodBoardDropzone'

export interface MoodBoardPickerProps {
  readonly open: boolean
  readonly selectedId: string | null
  readonly onSelect: (id: string) => void
  readonly onClear: () => void
  readonly onClose: () => void
}

/**
 * Modal for choosing a mood board from the user's library.
 *
 * Rendered through a portal so the 3D canvas and the sidebar's own stacking and
 * overflow cannot clip it.
 */
export function MoodBoardPicker({
  open,
  selectedId,
  onSelect,
  onClear,
  onClose,
}: MoodBoardPickerProps): React.JSX.Element | null {
  const items = useMoodBoardsStore((state) => state.items)
  const status = useMoodBoardsStore((state) => state.status)
  const error = useMoodBoardsStore((state) => state.error)
  const load = useMoodBoardsStore((state) => state.load)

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
      aria-label="Choose a mood board"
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
          <Image size={16} className="text-amber-400" />
          <div className="flex-1">
            <h2 className="text-[14px] font-semibold text-slate-100">Choose a mood board</h2>
            <p className="text-[11.5px] text-slate-500">
              Its palette drives the venue&apos;s surfaces and decor.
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
              <LoaderCircle size={16} className="animate-spin" /> Loading your mood boards…
            </p>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-3">
            {items.map((board, index) => (
              <BoardCard
                key={board.id}
                index={index}
                board={board}
                selected={board.id === selectedId}
                onSelect={() => onSelect(board.id)}
              />
            ))}

            {/* Uploading from here avoids sending someone out of the studio
                mid-edit just to add a board. */}
            <div className="flex min-h-[150px] flex-col">
              <MoodBoardDropzone compact onUploaded={(board) => onSelect(board.id)} />
            </div>
          </div>
        </div>

        <footer className="flex items-center justify-between gap-3 border-t border-ink-700 px-5 py-3">
          <button
            type="button"
            onClick={onClear}
            disabled={!selectedId}
            className="text-[12px] text-slate-400 transition hover:text-slate-200 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Use built-in themes instead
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

function BoardCard({
  board,
  index,
  selected,
  onSelect,
}: {
  readonly board: MoodBoardSummary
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
          src={board.thumbnail}
          alt=""
          className="h-full w-full object-contain"
          loading="lazy"
        />
        {selected ? (
          <span className="anim-pop absolute top-2 right-2 flex h-6 w-6 items-center justify-center rounded-full bg-amber-400 text-ink-950 shadow-lg">
            <Check size={13} />
          </span>
        ) : null}
      </div>

      <div className="flex flex-col gap-1.5 border-t border-ink-700 p-2.5">
        <span className="truncate text-[12px] font-medium text-slate-100">{board.name}</span>
        <span className="flex gap-0.5">
          {board.swatches.slice(0, 8).map((swatch) => (
            <span
              key={swatch.hex}
              style={{ backgroundColor: swatch.hex }}
              className="h-3 flex-1 rounded-sm border border-black/30"
            />
          ))}
        </span>
      </div>
    </button>
  )
}
