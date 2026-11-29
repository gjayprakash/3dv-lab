import { useEffect, useState } from 'react'
import type { CSSProperties } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, Clapperboard, LoaderCircle, Pencil, Sparkles, Trash2, TriangleAlert } from 'lucide-react'
import type { VisualiseCanvasSummary, VisualiseFolderSummary } from '@venue/shared'
import { VISUALISATION_IN_PROGRESS, VISUALISE_CANVAS_NAME_MAX } from '@venue/shared'
import { useIsMobile } from '../hooks/useBreakpoint'
import { FileDropzone } from '../components/ui/FileDropzone'
import { InlineRename } from '../components/ui/InlineRename'
import { SkeletonGrid } from '../components/ui/Skeleton'
import { WeddingModal } from '../components/ui/WeddingModal'
import { useMoodBoardsStore } from '../store/useMoodBoardsStore'
import { useVisualiseStore } from '../store/useVisualiseStore'
import { formatUsd, formatWhen } from '../utils/aiUsageFormat'
import { UNFILED, describeStage, themeName, venuesIn } from '../utils/visualiseCanvas'

/**
 * One wedding's venues: haldi, mehendi, sangeet, whatever it has.
 *
 * The middle of the three screens. Dropping a photo here files the venue into
 * this wedding and opens its canvas, so the shortest path from "I have a
 * photo" to "I am looking at it dressed" is still a drop and a click once a
 * wedding is open.
 *
 * `UNFILED` is a real destination here rather than a special case elsewhere:
 * it lists the venues in no wedding, including any whose wedding was
 * archived, and it is the one screen that cannot be renamed or dropped into,
 * because there is no folder row behind it.
 */
export function VisualiseFolderPage(): React.JSX.Element {
  const navigate = useNavigate()
  const isMobile = useIsMobile()
  const { folderId = UNFILED } = useParams()
  const {
    canvases, folders, listStatus, listError, uploadProgress,
    loadCanvases, loadFolders, createCanvas, archiveCanvas, updateCanvas, updateFolder, clearError,
  } = useVisualiseStore()
  const boards = useMoodBoardsStore((state) => state.items)
  const loadBoards = useMoodBoardsStore((state) => state.load)
  const [pendingDelete, setPendingDelete] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)

  useEffect(() => {
    void loadCanvases()
    void loadFolders()
    void loadBoards()
  }, [loadCanvases, loadFolders, loadBoards])

  const venues = venuesIn(folderId, canvases, folders)

  // Cards whose latest run is still going keep moving.
  const inFlight = venues.some((item) => item.lastRun && VISUALISATION_IN_PROGRESS.includes(item.lastRun.status))
  useEffect(() => {
    if (!inFlight) return
    const t = setInterval(() => void loadCanvases(), 4000)
    return () => clearInterval(t)
  }, [inFlight, loadCanvases])

  const folder = folders.find((entry) => entry.id === folderId) ?? null
  const unfiled = folderId === UNFILED
  // A folder id that matches nothing, once the list has actually loaded, is a
  // wedding that was archived or never existed — say so rather than show an
  // empty screen that looks like a wedding with no venues.
  const missing = !unfiled && !folder && listStatus === 'ready'

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-5xl px-4 py-6 sm:px-8 sm:py-10">
        <button
          type="button"
          onClick={() => navigate('/visualise')}
          className="flex items-center gap-1.5 text-[12.5px] text-slate-400 transition-colors hover:text-slate-100"
        >
          <ArrowLeft size={14} /> All weddings
        </button>

        <header className="mt-4 flex items-start gap-4 border-b border-ink-800 pb-4">
          {folder?.coverUrl ? (
            <img src={folder.coverUrl} alt="" className="hidden h-20 w-28 shrink-0 rounded-lg object-cover sm:block" />
          ) : null}
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="min-w-0 font-display text-[22px] tracking-tight text-slate-50">{folder?.name ?? (unfiled ? 'Unfiled' : 'Wedding')}</h1>
              <span className="shrink-0 text-[12.5px] text-slate-500">
                {venues.length} venue{venues.length === 1 ? '' : 's'}
              </span>
              {folder ? (
                <button
                  type="button"
                  onClick={() => setEditing(true)}
                  className="flex items-center gap-1.5 rounded-lg border border-ink-700 px-2.5 py-1 text-[11.5px] text-slate-400 transition-colors hover:border-amber-400/50 hover:text-slate-100"
                >
                  <Pencil size={12} /> Edit
                </button>
              ) : null}
            </div>
            {/* The wedding in the user's own words, where the name is. */}
            {folder?.description ? (
              <p className="max-w-2xl text-[12.5px] whitespace-pre-line text-slate-400">{folder.description}</p>
            ) : null}
          </div>
        </header>

        {/* The dialog that created the wedding is the one that edits it. */}
        {folder ? (
          <WeddingModal
            open={editing}
            wedding={folder}
            onClose={() => setEditing(false)}
            onSave={(details) => updateFolder(folder.id, details)}
          />
        ) : null}

        <p className="mt-3 text-[12.5px] text-slate-500">
          {unfiled
            ? 'Venues in no wedding yet. Move one into a wedding from its card.'
            : 'Drop a photo for each function. Each one is named after the function you pick, until you name it yourself.'}
        </p>

        {listError ? (
          <p className="anim-rise mt-5 flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2.5 text-[12.5px] text-red-200">
            <TriangleAlert size={15} className="mt-px shrink-0" /> <span className="flex-1">{listError}</span>
            <button type="button" onClick={clearError} className="text-red-300 hover:text-red-100">Dismiss</button>
          </p>
        ) : null}

        {missing ? (
          <p className="anim-rise mt-8 text-center text-[12.5px] text-slate-400">That wedding is no longer here. Its venues are under Unfiled.</p>
        ) : (
          <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {/* Unfiled has no folder to drop into; every wedding does, and it leads. */}
            {unfiled ? null : (
              <div className="anim-rise flex min-h-[220px] flex-col rounded-xl border border-ink-700 bg-ink-900 p-2">
                <div className="flex flex-1 flex-col [&>div]:flex-1">
                  <FileDropzone
                    accept="image/*,.heic,.heif"
                    capture={isMobile ? 'environment' : undefined}
                    busy={uploadProgress !== null}
                    label={isMobile ? 'Take a photo of the venue, or choose one' : 'Drop a venue photo here, or click to choose'}
                    busyLabel={uploadProgress !== null && uploadProgress < 1 ? `Uploading… ${Math.round(uploadProgress * 100)}%` : 'Opening the canvas…'}
                    hint="JPEG, PNG or WebP. Shoot it from where guests will stand."
                    onFile={async (file) => {
                      const id = await createCanvas(file, folderId)
                      if (id) navigate(`/visualise/${id}`)
                    }}
                  />
                </div>
              </div>
            )}

            {listStatus === 'loading' && venues.length === 0 ? <SkeletonGrid count={3} /> : null}

            {venues.map((item, index) => (
              <VenueCard
                key={item.id}
                item={item}
                index={index + 1}
                folders={folders}
                theme={item.lastRun ? themeName(item.lastRun.themeId, boards) : null}
                pendingDelete={pendingDelete === item.id}
                onOpen={() => navigate(item.lastRun?.themeId ? `/visualise/${item.id}?themeId=${encodeURIComponent(item.lastRun.themeId)}` : `/visualise/${item.id}`)}
                onRename={(name) => void updateCanvas(item.id, { name })}
                onMove={(next) => void updateCanvas(item.id, { folderId: next })}
                onDelete={() => {
                  if (pendingDelete === item.id) {
                    void archiveCanvas(item.id)
                    setPendingDelete(null)
                  } else setPendingDelete(item.id)
                }}
                onBlur={() => setPendingDelete((id) => (id === item.id ? null : id))}
              />
            ))}
          </div>
        )}

        {!missing && listStatus === 'ready' && venues.length === 0 && unfiled ? (
          <p className="anim-rise mt-8 text-center text-[12.5px] text-slate-400">Every venue belongs to a wedding.</p>
        ) : null}
      </div>
    </div>
  )
}

function VenueCard({ item, index, folders, theme, pendingDelete, onOpen, onRename, onMove, onDelete, onBlur }: {
  readonly item: VisualiseCanvasSummary
  readonly index: number
  readonly folders: readonly VisualiseFolderSummary[]
  readonly theme: string | null
  readonly pendingDelete: boolean
  readonly onOpen: () => void
  readonly onRename: (name: string) => void
  readonly onMove: (folderId: string | null) => void
  readonly onDelete: () => void
  readonly onBlur: () => void
}): React.JSX.Element {
  const last = item.lastRun
  const live = !!last && VISUALISATION_IN_PROGRESS.includes(last.status)
  const picture = last?.thumbnailUrl ?? item.venueUrl
  const home = folders.some((folder) => folder.id === item.folderId) ? item.folderId : null
  return (
    <article style={{ '--i': index } as CSSProperties} className="anim-rise anim-stagger group flex flex-col overflow-hidden rounded-xl border border-ink-700 bg-ink-900 transition-all duration-200 hover:-translate-y-0.5 hover:border-amber-400/50 hover:shadow-xl hover:shadow-black/40">
      <button type="button" onClick={onOpen} className="relative block text-left">
        <img src={picture} alt="" className={`aspect-[4/3] w-full object-cover transition-transform duration-500 group-hover:scale-[1.03] ${live ? 'opacity-70' : ''}`} />
        {/* The room itself, small, when the big picture is a look. */}
        {last?.thumbnailUrl ? <img src={item.venueUrl} alt="The venue" className="absolute bottom-2 left-2 h-12 w-16 rounded-md border border-white/20 object-cover shadow-lg" /> : null}
        {live && last ? (
          <span className="absolute inset-x-0 top-0 flex items-center gap-1.5 bg-ink-950/70 px-2.5 py-1.5 text-[11.5px] text-amber-200 backdrop-blur"><LoaderCircle size={12} className="animate-spin" /> {describeStage(last.status)}</span>
        ) : null}
        {last?.status === 'failed' ? <span className="absolute inset-x-0 top-0 flex items-center gap-1.5 bg-red-950/70 px-2.5 py-1.5 text-[11.5px] text-red-200 backdrop-blur"><TriangleAlert size={12} /> Last run did not finish</span> : null}
        {item.videoCount > 0 ? (
          <span className="absolute top-2 right-2 flex items-center gap-1 rounded-full border border-white/20 bg-ink-950/80 px-2 py-0.5 text-[10.5px] font-medium text-slate-100 backdrop-blur" title={`${item.videoCount} walkthrough${item.videoCount === 1 ? '' : 's'}`}>
            <Clapperboard size={11} /> {item.videoCount}
          </span>
        ) : null}
      </button>
      <div className="flex flex-1 flex-col gap-1 p-3">
        <InlineRename maxLength={VISUALISE_CANVAS_NAME_MAX} value={item.name} onCommit={onRename} as="span" className="text-[13px] font-medium text-slate-100" label="Rename venue" />
        <span className="truncate text-[11.5px] text-slate-500">{theme ?? 'No theme yet'} · {item.runCount} run{item.runCount === 1 ? '' : 's'}</span>
        {folders.length > 0 ? (
          // A select rather than dragging: it works the same on a phone, and
          // the card is already a link, which drag handles fight with.
          <select
            value={home ?? ''}
            aria-label="Which wedding this venue belongs to"
            onChange={(event) => onMove(event.target.value || null)}
            className="mt-1 w-full truncate rounded-md border border-ink-700 bg-ink-950 px-1.5 py-1 text-[11.5px] text-slate-400 outline-none focus:border-amber-400"
          >
            <option value="">Unfiled</option>
            {folders.map((folder) => (
              <option key={folder.id} value={folder.id}>{folder.name}</option>
            ))}
          </select>
        ) : null}
      </div>
      <footer className="flex items-center justify-between border-t border-ink-700 px-3 py-2">
        <span className="flex items-center gap-2 text-[11px] text-slate-600">
          {last ? <span className="flex items-center gap-1 rounded-md bg-amber-400/10 px-1.5 py-0.5 text-[10.5px] text-amber-300"><Sparkles size={11} /> {formatUsd(last.costUsd, live)}</span> : null}
          {formatWhen(item.updatedAt)}
        </span>
        <button type="button" onClick={onDelete} onBlur={onBlur} className={`flex min-h-[36px] items-center gap-1 rounded px-1.5 text-[11px] transition ${pendingDelete ? 'bg-red-500/20 text-red-300' : 'text-slate-600 hover:text-red-300'}`}>
          <Trash2 size={12} /> {pendingDelete ? 'Confirm' : 'Remove'}
        </button>
      </footer>
    </article>
  )
}
