import { useCallback, useState } from 'react'
import { Image, LoaderCircle, Palette, Replace, TriangleAlert, X } from 'lucide-react'
import { api } from '../../api/client'
import { useVenueStore } from '../../store/useVenueStore'
import { textureFromDataUrl } from '../../utils/moodBoard'
import { MoodBoardPicker } from './MoodBoardPicker'

/**
 * The studio's mood board control.
 *
 * Boards are no longer uploaded here — they live in the user's library and are
 * chosen from it, so the same palette can dress several venues. Applying one
 * fetches its full-resolution page and rebuilds the wall/floor texture.
 */
export function MoodBoardSection(): React.JSX.Element {
  const moodBoard = useVenueStore((state) => state.moodBoard)
  const applyMoodBoard = useVenueStore((state) => state.applyMoodBoard)
  const clearMoodBoard = useVenueStore((state) => state.clearMoodBoard)
  const failMoodBoard = useVenueStore((state) => state.failMoodBoard)

  const [pickerOpen, setPickerOpen] = useState(false)
  const [applying, setApplying] = useState(false)

  const applied = moodBoard.status === 'ready'

  const select = useCallback(
    async (id: string): Promise<void> => {
      setApplying(true)
      try {
        // The list only carries thumbnails; the texture needs the full page.
        const detail = await api.getMoodBoard(id)
        applyMoodBoard({
          id: detail.id,
          fileName: detail.fileName,
          pageCount: detail.pageCount,
          swatches: detail.swatches.map((swatch) => ({ ...swatch })),
          preview: detail.preview,
          texture: await textureFromDataUrl(detail.preview),
        })
        setPickerOpen(false)
      } catch (cause) {
        failMoodBoard(cause instanceof Error ? cause.message : 'Could not apply that mood board.')
      } finally {
        setApplying(false)
      }
    },
    [applyMoodBoard, failMoodBoard],
  )

  return (
    <div className="flex flex-col gap-2.5">
      {applied && moodBoard.preview ? (
        <figure className="overflow-hidden rounded-lg border border-ink-700">
          <img
            src={moodBoard.preview}
            alt={`Mood board: ${moodBoard.fileName ?? 'page 1'}`}
            className="block max-h-36 w-full bg-ink-950 object-contain"
          />
          <figcaption className="flex items-center justify-between gap-2 bg-ink-850 px-2.5 py-1.5 text-[11px] text-slate-400">
            <span className="truncate">{moodBoard.fileName}</span>
            <button
              type="button"
              onClick={clearMoodBoard}
              title="Use built-in themes instead"
              className="flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 hover:bg-ink-800 hover:text-slate-100"
            >
              <X size={11} /> Remove
            </button>
          </figcaption>
        </figure>
      ) : null}

      <button
        type="button"
        onClick={() => setPickerOpen(true)}
        disabled={applying}
        className={`flex items-center justify-center gap-2 rounded-lg border py-2.5 text-[12px] font-medium transition disabled:cursor-not-allowed disabled:opacity-60 ${
          applied
            ? 'border-ink-700 text-slate-300 hover:border-amber-400/50'
            : 'border-dashed border-ink-600 bg-ink-950 text-slate-400 hover:border-amber-400/60 hover:text-slate-200'
        }`}
      >
        {applying ? (
          <LoaderCircle size={15} className="animate-spin" />
        ) : applied ? (
          <Replace size={14} />
        ) : (
          <Image size={15} />
        )}
        {applying ? 'Applying…' : applied ? 'Change mood board' : 'Choose a mood board'}
      </button>

      {moodBoard.status === 'error' && moodBoard.error ? (
        <p className="flex items-start gap-2 rounded-md border border-red-500/40 bg-red-500/10 px-2.5 py-2 text-[11.5px] text-red-200">
          <TriangleAlert size={14} className="mt-px shrink-0" />
          <span className="break-words">{moodBoard.error}</span>
        </p>
      ) : null}

      <p className="flex items-center gap-1.5 text-[11px] text-slate-500">
        <Palette size={12} />
        {applied
          ? `${moodBoard.swatches.length} colours from this board.`
          : 'Pick one to theme the venue from its colours.'}
      </p>

      <MoodBoardPicker
        open={pickerOpen}
        selectedId={moodBoard.id}
        onSelect={(id) => void select(id)}
        onClear={() => {
          clearMoodBoard()
          setPickerOpen(false)
        }}
        onClose={() => setPickerOpen(false)}
      />
    </div>
  )
}
