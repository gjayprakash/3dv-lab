import { useEffect, useState } from 'react'
import type { CSSProperties } from 'react'
import { useNavigate } from 'react-router-dom'
import { FolderOpen, FolderPlus, Images, TriangleAlert, Wand2 } from 'lucide-react'
import { VISUALISE_FOLDER_NAME_MAX } from '@venue/shared'
import { InlineRename } from '../components/ui/InlineRename'
import { PageHeader } from '../components/ui/PageHeader'
import { SkeletonGrid } from '../components/ui/Skeleton'
import { WeddingModal } from '../components/ui/WeddingModal'
import { useVisualiseStore } from '../store/useVisualiseStore'
import { formatWhen } from '../utils/aiUsageFormat'
import { UNFILED, unfiledOf } from '../utils/visualiseCanvas'

/**
 * The weddings, and nothing else.
 *
 * One real wedding is several venues — haldi, mehendi, sangeet, pheras,
 * reception — so the top of Visualise is the weddings, opening one shows its
 * venues, and opening a venue is the canvas. Three screens rather than one
 * long page: a decorator running six weddings at once should see six things
 * here, not ninety.
 *
 * Venues that belong to no wedding, and venues whose wedding was archived,
 * gather in one "Unfiled" card, which opens the same venue screen. That is
 * what lets archiving a wedding write to no venue at all — nothing is ever
 * stranded, because Unfiled is always reachable.
 */
export function VisualisePage(): React.JSX.Element {
  const navigate = useNavigate()
  const { canvases, folders, listStatus, listError, loadCanvases, loadFolders, createFolder, updateFolder, archiveFolder, clearError } = useVisualiseStore()
  const [pendingDelete, setPendingDelete] = useState<string | null>(null)
  const [composing, setComposing] = useState(false)

  useEffect(() => {
    void loadCanvases()
    void loadFolders()
  }, [loadCanvases, loadFolders])

  const unfiled = unfiledOf(canvases, folders)
  const empty = listStatus === 'ready' && folders.length === 0 && unfiled.length === 0

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-5xl px-4 py-6 sm:px-8 sm:py-10">
        <PageHeader icon={Wand2} title="Visualise" subtitle="A wedding holds its venues — haldi, mehendi, sangeet, reception. Open one to dress its rooms.">
          <button
            type="button"
            onClick={() => setComposing(true)}
            className="flex items-center gap-1.5 rounded-lg bg-accent px-3.5 py-2 text-[12.5px] font-semibold text-ink-950 transition-transform duration-150 [transition-timing-function:var(--ease-spring)] hover:scale-[1.03]"
          >
            <FolderPlus size={14} /> New wedding
          </button>
        </PageHeader>

        {/*
          Named, described and given a face before it exists: an empty folder
          called "New wedding" is one somebody has to go back and rename, and
          a grid of identical grey cards is what folders are here to prevent.
        */}
        <WeddingModal
          open={composing}
          wedding={null}
          onClose={() => setComposing(false)}
          onSave={async (details) => {
            const id = await createFolder(details)
            if (id) navigate(`/visualise/folders/${id}`)
            return id !== null
          }}
        />

        {listError ? (
          <p className="anim-rise mt-5 flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2.5 text-[12.5px] text-red-200">
            <TriangleAlert size={15} className="mt-px shrink-0" /> <span className="flex-1">{listError}</span>
            <button type="button" onClick={clearError} className="text-red-300 hover:text-red-100">Dismiss</button>
          </p>
        ) : null}

        <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {listStatus === 'loading' && folders.length === 0 ? <SkeletonGrid count={3} /> : null}

          {folders.map((folder, index) => (
            <FolderCard
              key={folder.id}
              index={index + 1}
              name={folder.name}
              description={folder.description}
              cover={folder.coverUrl}
              count={folder.venueCount}
              when={formatWhen(folder.updatedAt)}
              onOpen={() => navigate(`/visualise/folders/${folder.id}`)}
              onRename={(name) => void updateFolder(folder.id, { name })}
              pendingDelete={pendingDelete === folder.id}
              onDelete={() => {
                if (pendingDelete === folder.id) {
                  void archiveFolder(folder.id)
                  setPendingDelete(null)
                } else setPendingDelete(folder.id)
              }}
              onBlur={() => setPendingDelete((id) => (id === folder.id ? null : id))}
            />
          ))}

          {unfiled.length > 0 ? (
            <FolderCard
              index={folders.length + 1}
              name="Unfiled"
              description={null}
              cover={unfiled[0]?.lastRun?.thumbnailUrl ?? unfiled[0]?.venueUrl ?? null}
              count={unfiled.length}
              when="Venues in no wedding"
              onOpen={() => navigate(`/visualise/folders/${UNFILED}`)}
            />
          ) : null}
        </div>

        {empty ? (
          <p className="anim-rise mt-10 text-center text-[12.5px] text-slate-400">
            Nothing here yet. Make a wedding, then drop your venue photos into it.
          </p>
        ) : null}
      </div>
    </div>
  )
}

/**
 * One wedding, as a card.
 *
 * Also stands in for Unfiled, which has no row behind it and so cannot be
 * renamed or removed — the absent handlers are what say so.
 */
function FolderCard({ index, name, description, cover, count, when, onOpen, onRename, pendingDelete, onDelete, onBlur }: {
  readonly index: number
  readonly name: string
  readonly description: string | null
  readonly cover: string | null
  readonly count: number
  readonly when: string
  readonly onOpen: () => void
  readonly onRename?: (name: string) => void
  readonly pendingDelete?: boolean
  readonly onDelete?: () => void
  readonly onBlur?: () => void
}): React.JSX.Element {
  return (
    <article style={{ '--i': index } as CSSProperties} className="anim-rise anim-stagger group flex flex-col overflow-hidden rounded-xl border border-ink-700 bg-ink-900 transition-all duration-200 hover:-translate-y-0.5 hover:border-amber-400/50 hover:shadow-xl hover:shadow-black/40">
      <button type="button" onClick={onOpen} className="relative block text-left">
        {cover ? (
          <img src={cover} alt="" className="aspect-[4/3] w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]" />
        ) : (
          <span className="flex aspect-[4/3] w-full items-center justify-center bg-[radial-gradient(70%_70%_at_50%_40%,#1b212b,#12161c)] text-slate-600">
            <FolderOpen size={30} />
          </span>
        )}
        <span className="absolute top-2 right-2 flex items-center gap-1 rounded-full border border-white/20 bg-ink-950/80 px-2 py-0.5 text-[10.5px] font-medium text-slate-100 backdrop-blur">
          <Images size={11} /> {count}
        </span>
      </button>
      <div className="flex flex-1 flex-col gap-1 p-3">
        {onRename ? (
          <InlineRename maxLength={VISUALISE_FOLDER_NAME_MAX} value={name} onCommit={onRename} label="Rename wedding" className="text-[13px] font-medium text-slate-100" />
        ) : (
          <span className="truncate text-[13px] font-medium text-slate-100">{name}</span>
        )}
        <span className="line-clamp-2 text-[11.5px] text-slate-500" title={description ?? undefined}>
          {description ?? `${count} venue${count === 1 ? '' : 's'}`}
        </span>
      </div>
      <footer className="flex items-center justify-between border-t border-ink-700 px-3 py-2">
        <span className="truncate text-[11px] text-slate-600">{when}</span>
        {onDelete ? (
          <button
            type="button"
            onClick={onDelete}
            onBlur={onBlur}
            title="The venues inside are kept; they move to Unfiled."
            className={`flex min-h-[36px] items-center gap-1 rounded px-1.5 text-[11px] transition ${pendingDelete ? 'bg-red-500/20 text-red-300' : 'text-slate-600 hover:text-red-300'}`}
          >
            {pendingDelete ? 'Remove, venues kept' : 'Remove'}
          </button>
        ) : null}
      </footer>
    </article>
  )
}
