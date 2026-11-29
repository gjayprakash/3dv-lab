import { useEffect, useState } from 'react'
import type { CSSProperties } from 'react'
import { Eye, Palette, Trash2, TriangleAlert } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useMoodBoardsStore } from '../store/useMoodBoardsStore'
import { MOOD_BOARD_NAME_MAX } from '@venue/shared'
import { InlineRename } from '../components/ui/InlineRename'
import { MoodBoardDropzone } from '../components/ui/MoodBoardDropzone'
import { SkeletonGrid } from '../components/ui/Skeleton'
import { PageHeader } from '../components/ui/PageHeader'

export function ThemesPage(): React.JSX.Element {
  const items = useMoodBoardsStore((state) => state.items)
  const status = useMoodBoardsStore((state) => state.status)
  const error = useMoodBoardsStore((state) => state.error)
  const load = useMoodBoardsStore((state) => state.load)
  const rename = useMoodBoardsStore((state) => state.rename)
  const remove = useMoodBoardsStore((state) => state.remove)

  const [pendingDelete, setPendingDelete] = useState<string | null>(null)

  useEffect(() => {
    void load()
  }, [load])

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-5xl px-8 py-10">
        <PageHeader
          icon={Palette}
          title="Themes"
          subtitle="Upload mood boards once and reuse them across venues. The palette is read from the page and drives surfaces and decor in the studio."
        />

        <div className="anim-rise anim-stagger mt-6" style={{ '--i': 2 } as CSSProperties}>
          <MoodBoardDropzone />
        </div>

        {error ? (
          <p className="anim-rise mt-5 flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2.5 text-[12.5px] text-red-200">
            <TriangleAlert size={15} className="mt-px shrink-0" /> {error}
          </p>
        ) : null}

        {status === 'loading' && items.length === 0 ? <SkeletonGrid count={3} /> : null}

        {status === 'ready' && items.length === 0 ? (
          <div className="anim-rise mt-8 flex flex-col items-center gap-3 rounded-xl border border-dashed border-ink-700 py-14 text-center">
            <Palette size={24} className="animate-[breathe_3s_ease-in-out_infinite] text-amber-400" />
            <p className="text-[14px] font-medium text-slate-200">No mood boards yet</p>
            <p className="max-w-sm text-[12.5px] text-slate-500">
              Drop a PDF above. Its dominant colours become a palette you can apply to any venue.
            </p>
          </div>
        ) : null}

        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((board, index) => (
            <article
              key={board.id}
              style={{ '--i': index } as CSSProperties}
              className="anim-rise anim-stagger group flex flex-col overflow-hidden rounded-xl border border-ink-700 bg-ink-900 transition-all duration-200 hover:-translate-y-0.5 hover:border-amber-400/50 hover:shadow-xl hover:shadow-black/40"
            >
              <div className="relative aspect-[4/3] bg-ink-950">
                <img
                  src={board.thumbnail}
                  alt={`Mood board: ${board.name}`}
                  className="h-full w-full object-contain transition-transform duration-500 group-hover:scale-[1.04]"
                  loading="lazy"
                />
                {/* Always visible rather than hover-only: the thumbnail shows
                    page 1, and on a forty-page board there is no other clue
                    that the rest of the document is there to read. It opens
                    the board itself rather than the raw PDF — the palette and
                    the objects found on it are more use than the pages, and
                    the pages are one click away inside. */}
                <Link
                  to={`/moodboards/${board.id}`}
                  title={`Open ${board.name}: its palette, its objects and all ${board.pageCount} pages`}
                  aria-label={`Open ${board.name}`}
                  className="absolute top-2 right-2 flex h-8 w-8 items-center justify-center rounded-lg border border-ink-600 bg-ink-950/85 text-slate-300 backdrop-blur transition hover:border-amber-400 hover:text-amber-400"
                >
                  <Eye size={15} />
                </Link>
                {board.pageCount > 1 ? (
                  <span className="absolute bottom-2 left-2 rounded-md bg-ink-950/85 px-1.5 py-0.5 text-[10.5px] text-slate-300 backdrop-blur">
                    {board.pageCount} pages
                  </span>
                ) : null}
              </div>

              <div className="flex flex-1 flex-col gap-2.5 border-t border-ink-700 p-3">
                <InlineRename maxLength={MOOD_BOARD_NAME_MAX} value={board.name} onCommit={(next) => void rename(board.id, next)} />

                <div className="flex gap-0.5">
                  {board.swatches.slice(0, 8).map((swatch) => (
                    <span
                      key={swatch.hex}
                      title={swatch.hex}
                      style={{ backgroundColor: swatch.hex }}
                      className="h-5 flex-1 rounded-sm border border-black/30"
                    />
                  ))}
                </div>

                <div className="mt-auto flex items-center justify-between pt-1">
                  <span className="truncate text-[11px] text-slate-600">{board.fileName}</span>
                  {/* Two-step delete: the second click confirms, so a board is
                      never lost to one misclick. */}
                  <button
                    type="button"
                    onClick={() => {
                      if (pendingDelete === board.id) {
                        void remove(board.id)
                        setPendingDelete(null)
                      } else {
                        setPendingDelete(board.id)
                      }
                    }}
                    onBlur={() => setPendingDelete((id) => (id === board.id ? null : id))}
                    className={`flex shrink-0 items-center gap-1 rounded px-1.5 py-1 text-[11px] transition ${
                      pendingDelete === board.id
                        ? 'bg-red-500/20 text-red-300'
                        : 'text-slate-600 hover:text-red-300'
                    }`}
                  >
                    <Trash2 size={12} />
                    {pendingDelete === board.id ? 'Confirm' : 'Delete'}
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>

        {items.length > 0 ? (
          <p className="mt-6 text-[11.5px] text-slate-600">
            The palette is read from page 1; the eye opens the board, where its pages and the
            objects found on them live. Deleting a board leaves any venue using it on the
            built-in themes.
          </p>
        ) : null}
      </div>
    </div>
  )
}
