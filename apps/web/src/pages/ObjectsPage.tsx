import { useEffect, useState } from 'react'
import type { CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { Archive, Box, LoaderCircle, Lock, Palette, RotateCcw, Trash2, TriangleAlert, Upload, X } from 'lucide-react'
import type { DecorDefinition, DecorUsage } from '@venue/shared'
import { DECOR_CATEGORIES } from '@venue/shared'
import { DecorColorsModal } from '../components/ui/DecorColorsModal'
import { DecorUploadModal } from '../components/ui/DecorUploadModal'
import { CATEGORY_ICONS } from '../components/ui/ObjectLibrary'
import { PageHeader } from '../components/ui/PageHeader'
import { SkeletonGrid } from '../components/ui/Skeleton'
import { useDecorCatalogStore } from '../store/useDecorCatalogStore'
import { MOUNT_LABEL } from '../utils/decorCatalog'

type Tab = 'mine' | 'defaults' | 'deleted'

/** "Used in 2 projects", or that it is used nowhere. */
function usageLine(usage: DecorUsage): string {
  if (usage.projectCount === 0) return 'Not placed in any project.'
  return `Used in ${usage.projectCount} ${usage.projectCount === 1 ? 'project' : 'projects'} — ${usage.projectCount === 1 ? 'it' : 'they'} will keep showing this object.`
}

function categoryLabel(item: DecorDefinition): string {
  return DECOR_CATEGORIES.find((entry) => entry.id === item.category)?.label ?? item.category
}

/**
 * The object catalogue, managed: the user's own uploads, the built-in pieces
 * for reference, and what the user deleted.
 *
 * This is the only place an object is deleted from; the studio's library
 * just places. Deleting removes an object from the library only. Every
 * project that placed it keeps rendering it exactly as saved, which is why
 * the confirm says how many will, and why an object stays in the Deleted tab,
 * restorable, until no project places it any more — only then can it go for
 * good. The built-in pieces are everyone's: shown, never changed.
 */
export function ObjectsPage(): React.JSX.Element {
  const items = useDecorCatalogStore((state) => state.items)
  const archived = useDecorCatalogStore((state) => state.archived)
  const status = useDecorCatalogStore((state) => state.status)
  const error = useDecorCatalogStore((state) => state.error)
  const load = useDecorCatalogStore((state) => state.load)
  const remove = useDecorCatalogStore((state) => state.remove)
  const restore = useDecorCatalogStore((state) => state.restore)
  const removePermanently = useDecorCatalogStore((state) => state.removePermanently)

  const [tab, setTab] = useState<Tab>('mine')
  const [uploadOpen, setUploadOpen] = useState(false)
  const [deleting, setDeleting] = useState<DecorDefinition | null>(null)
  const [colouring, setColouring] = useState<DecorDefinition | null>(null)

  useEffect(() => {
    void load(true)
  }, [load])

  const mine = items.filter((item) => item.ownerId !== null)
  const defaults = items.filter((item) => item.ownerId === null)
  const shown = tab === 'mine' ? mine : tab === 'defaults' ? defaults : archived

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-5xl px-8 py-10">
        <PageHeader
          icon={Box}
          title="Objects"
          subtitle="Your own models, uploaded once and placed in any venue, beside the built-in pieces every account has."
        >
          <button
            type="button"
            onClick={() => setUploadOpen(true)}
            className="anim-rise flex items-center gap-2 rounded-lg bg-amber-400 px-3.5 py-2 text-[12.5px] font-semibold text-ink-950 transition hover:bg-amber-300"
          >
            <Upload size={14} /> Upload object
          </button>
        </PageHeader>

        <div className="anim-rise anim-stagger mt-6 flex gap-1 rounded-lg bg-ink-900 p-1 sm:w-fit" style={{ '--i': 2 } as CSSProperties}>
          {(
            [
              { id: 'mine' as const, label: 'My objects', count: mine.length },
              { id: 'defaults' as const, label: 'Built-in', count: defaults.length },
              { id: 'deleted' as const, label: 'Deleted', count: archived.length },
            ]
          ).map(({ id, label, count }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              aria-pressed={tab === id}
              className={`flex items-center gap-2 rounded-md px-3.5 py-1.5 text-[12px] font-medium transition ${
                tab === id ? 'bg-amber-400 text-ink-950' : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              {label}
              <span className={`rounded-full px-1.5 text-[10.5px] ${tab === id ? 'bg-ink-950/15' : 'bg-ink-950'}`}>{count}</span>
            </button>
          ))}
        </div>

        {error ? (
          <p className="anim-rise mt-5 flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2.5 text-[12.5px] text-red-200">
            <TriangleAlert size={15} className="mt-px shrink-0" /> {error}
          </p>
        ) : null}

        {status === 'loading' && shown.length === 0 ? <SkeletonGrid count={3} /> : null}

        {status === 'ready' && shown.length === 0 ? (
          <div className="anim-rise mt-8 flex flex-col items-center gap-3 rounded-xl border border-dashed border-ink-700 py-14 text-center">
            {tab === 'mine' ? (
              <>
                <Box size={24} className="animate-[breathe_3s_ease-in-out_infinite] text-amber-400" />
                <p className="text-[14px] font-medium text-slate-200">No objects of your own yet</p>
                <p className="max-w-sm text-[12.5px] text-slate-500">
                  Upload a .glb model and state its real size. It joins the library in every studio, alongside the built-in pieces.
                </p>
              </>
            ) : tab === 'defaults' ? (
              <>
                <Box size={24} className="text-slate-500" />
                <p className="text-[14px] font-medium text-slate-200">No built-in objects</p>
                <p className="max-w-sm text-[12.5px] text-slate-500">The server has not seeded its defaults yet.</p>
              </>
            ) : (
              <>
                <Archive size={24} className="text-slate-500" />
                <p className="text-[14px] font-medium text-slate-200">Nothing deleted</p>
                <p className="max-w-sm text-[12.5px] text-slate-500">Objects you delete wait here, and can be restored, until no project places them.</p>
              </>
            )}
          </div>
        ) : null}

        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((item, index) =>
            tab === 'mine' ? (
              <ObjectCard key={item.id} item={item} index={index} onColors={() => setColouring(item)} onDelete={() => setDeleting(item)} />
            ) : tab === 'defaults' ? (
              <ObjectCard key={item.id} item={item} index={index} />
            ) : (
              <DeletedCard key={item.id} item={item} index={index} onRestore={() => void restore(item.id)} onDestroy={() => void removePermanently(item.id)} />
            ),
          )}
        </div>

        {shown.length > 0 ? (
          <p className="mt-6 text-[11.5px] text-slate-600">
            {tab === 'defaults'
              ? 'The built-in pieces come with every account and cannot be renamed, changed or deleted. Upload your own to add to them.'
              : 'Deleting an object takes it out of the library only. Projects that placed it keep showing it exactly as saved, and it can be restored from the Deleted tab. An object no project places can be removed for good from there.'}
          </p>
        ) : null}

        <DecorUploadModal open={uploadOpen} onClose={() => setUploadOpen(false)} onUploaded={() => setTab('mine')} />
        <DecorColorsModal item={colouring} onClose={() => setColouring(null)} />
        <DeleteConfirm
          item={deleting}
          onCancel={() => setDeleting(null)}
          onConfirm={() => {
            if (deleting) void remove(deleting.id)
            setDeleting(null)
          }}
        />
      </div>
    </div>
  )
}

/** The upload's own picture, or — for a built-in piece, drawn parametrically — its category's icon in its first slot colour, as the studio library shows it. */
function Thumbnail({ item }: { readonly item: DecorDefinition }): React.JSX.Element {
  const Icon = CATEGORY_ICONS[item.category]
  const tint = item.slots[0]?.defaultColor ?? '#e0b64a'
  return (
    <div className="relative aspect-[4/3] bg-ink-950">
      {item.thumbnailUrl ? (
        <img src={item.thumbnailUrl} alt="" className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.04]" loading="lazy" />
      ) : (
        <div className="flex h-full w-full items-center justify-center" style={{ backgroundColor: `${tint}14`, color: tint }}>
          <Icon size={44} strokeWidth={1.2} />
        </div>
      )}
      <span className="absolute bottom-2 left-2 rounded-md bg-ink-950/85 px-1.5 py-0.5 text-[10.5px] text-slate-300 backdrop-blur">
        {categoryLabel(item)} · {MOUNT_LABEL[item.mount]}
      </span>
    </div>
  )
}

/** A card in the library tabs. With `onDelete` it is the user's and can be recoloured or go; without, it is built in and only shown. */
function ObjectCard({
  item,
  index,
  onColors,
  onDelete,
}: {
  readonly item: DecorDefinition
  readonly index: number
  readonly onColors?: () => void
  readonly onDelete?: () => void
}): React.JSX.Element {
  const mapped = item.nodeSlots ? Object.keys(item.nodeSlots).length : 0
  return (
    <article
      style={{ '--i': index } as CSSProperties}
      className="anim-rise anim-stagger group flex flex-col overflow-hidden rounded-xl border border-ink-700 bg-ink-900 transition-all duration-200 hover:-translate-y-0.5 hover:border-amber-400/50 hover:shadow-xl hover:shadow-black/40"
    >
      <Thumbnail item={item} />
      <div className="flex flex-1 flex-col gap-2.5 border-t border-ink-700 p-3">
        <h2 className="min-w-0 truncate text-[13px] font-medium text-slate-100">{item.name}</h2>
        <p className="font-mono text-[11px] text-slate-500">
          {item.footprint[0]} x {item.footprint[1]} x {item.height} m
        </p>
        <div className="mt-auto flex items-center justify-between gap-2 pt-1">
          {onColors ? (
            <button
              type="button"
              onClick={onColors}
              title={mapped > 0 ? `${mapped} ${mapped === 1 ? 'part takes' : 'parts take'} a slot colour` : 'No part takes a slot colour yet; the swatches do nothing until one does'}
              className={`flex shrink-0 items-center gap-1 rounded px-1.5 py-1 text-[11px] transition hover:text-amber-300 ${mapped > 0 ? 'text-slate-500' : 'text-amber-300/80'}`}
            >
              <Palette size={12} /> {mapped > 0 ? 'Colours' : 'Set colours'}
            </button>
          ) : (
            <span />
          )}
          {onDelete ? (
            <button
              type="button"
              onClick={onDelete}
              className="flex shrink-0 items-center gap-1 rounded px-1.5 py-1 text-[11px] text-slate-600 transition hover:text-red-300"
            >
              <Trash2 size={12} /> Delete
            </button>
          ) : (
            <span className="flex shrink-0 items-center gap-1 px-1.5 py-1 text-[11px] text-slate-600" title="Built-in pieces cannot be changed or deleted">
              <Lock size={11} /> Built-in
            </span>
          )}
        </div>
      </div>
    </article>
  )
}

/**
 * A deleted item. Its usage is asked for once the card shows, because whether
 * it can go for good depends on it — and a second click confirms, as with a
 * plan, since this one cannot be undone.
 */
function DeletedCard({
  item,
  index,
  onRestore,
  onDestroy,
}: {
  readonly item: DecorDefinition
  readonly index: number
  readonly onRestore: () => void
  readonly onDestroy: () => void
}): React.JSX.Element {
  const usage = useDecorCatalogStore((state) => state.usage)
  const [used, setUsed] = useState<DecorUsage | null>(null)
  const [confirming, setConfirming] = useState(false)

  useEffect(() => {
    let cancelled = false
    usage(item.id)
      .then((result) => {
        if (!cancelled) setUsed(result)
      })
      .catch(() => {
        // Unknown usage means no permanent delete is offered; restoring is always safe.
        if (!cancelled) setUsed(null)
      })
    return () => {
      cancelled = true
    }
  }, [item.id, usage])

  return (
    <article
      style={{ '--i': index } as CSSProperties}
      className="anim-rise anim-stagger group flex flex-col overflow-hidden rounded-xl border border-ink-700 bg-ink-900 opacity-80 transition-all duration-200 hover:opacity-100"
    >
      <Thumbnail item={item} />
      <div className="flex flex-1 flex-col gap-2.5 border-t border-ink-700 p-3">
        <h2 className="min-w-0 truncate text-[13px] font-medium text-slate-100">{item.name}</h2>
        <p className="text-[11px] text-slate-500">
          {used === null ? 'Checking projects…' : used.projectCount === 0 ? 'Not placed in any project.' : `Used in ${used.projectCount} ${used.projectCount === 1 ? 'project' : 'projects'}; kept for them.`}
        </p>
        <div className="mt-auto flex items-center justify-between gap-2 pt-1">
          <button
            type="button"
            onClick={onRestore}
            className="flex shrink-0 items-center gap-1 rounded px-1.5 py-1 text-[11px] text-slate-400 transition hover:text-amber-300"
          >
            <RotateCcw size={12} /> Restore
          </button>
          {used !== null && used.projectCount === 0 ? (
            <button
              type="button"
              onClick={() => {
                if (confirming) {
                  onDestroy()
                  setConfirming(false)
                } else {
                  setConfirming(true)
                }
              }}
              onBlur={() => setConfirming(false)}
              className={`flex shrink-0 items-center gap-1 rounded px-1.5 py-1 text-[11px] transition ${
                confirming ? 'bg-red-500/20 text-red-300' : 'text-slate-600 hover:text-red-300'
              }`}
            >
              <Trash2 size={12} />
              {confirming ? 'Confirm' : 'Delete permanently'}
            </button>
          ) : null}
        </div>
      </div>
    </article>
  )
}

/** Asks the server which projects place the item before the user decides, so "delete" is never a surprise later. */
function DeleteConfirm({ item, onCancel, onConfirm }: { readonly item: DecorDefinition | null; readonly onCancel: () => void; readonly onConfirm: () => void }): React.JSX.Element | null {
  const usage = useDecorCatalogStore((state) => state.usage)
  const [used, setUsed] = useState<DecorUsage | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!item) return
    let cancelled = false
    setUsed(null)
    setFailed(false)
    usage(item.id)
      .then((result) => {
        if (!cancelled) setUsed(result)
      })
      .catch(() => {
        if (!cancelled) setFailed(true)
      })
    return () => {
      cancelled = true
    }
  }, [item, usage])

  useEffect(() => {
    if (!item) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [item, onCancel])

  if (!item) return null

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={`Delete ${item.name}`} className="fixed inset-0 z-50 flex items-center justify-center p-6">
      <button type="button" aria-label="Close" onClick={onCancel} className="anim-fade absolute inset-0 cursor-default bg-black/70 backdrop-blur-sm" />
      <div className="anim-pop relative flex w-full max-w-md flex-col overflow-hidden rounded-2xl border border-ink-700 bg-ink-900 shadow-2xl">
        <header className="flex items-center gap-3 border-b border-ink-700 px-5 py-3.5">
          <Trash2 size={16} className="text-red-300" />
          <h2 className="flex-1 text-[14px] font-semibold text-slate-100">Delete “{item.name}”?</h2>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close"
            className="rounded-md p-1.5 text-slate-500 transition-all duration-150 hover:rotate-90 hover:bg-ink-800 hover:text-slate-200"
          >
            <X size={16} />
          </button>
        </header>
        <div className="flex flex-col gap-3 px-5 py-4 text-[12.5px] text-slate-300">
          <p>It leaves your library and stops being offered in the studio. You can restore it from the Deleted tab.</p>
          {used === null && !failed ? (
            <p className="flex items-center gap-2 text-slate-500">
              <LoaderCircle size={14} className="animate-spin" /> Checking your projects…
            </p>
          ) : null}
          {failed ? <p className="text-slate-500">Could not check which projects use it; they will keep showing it either way.</p> : null}
          {used ? (
            <div className="rounded-lg border border-ink-700 bg-ink-950 px-3 py-2.5">
              <p className={used.projectCount > 0 ? 'text-amber-200' : 'text-slate-400'}>{usageLine(used)}</p>
              {used.projects.length > 0 ? (
                <ul className="mt-1.5 flex flex-col gap-0.5 text-[11.5px] text-slate-400">
                  {used.projects.slice(0, 6).map((project) => (
                    <li key={project.id} className="truncate">
                      · {project.name}
                    </li>
                  ))}
                  {used.projects.length > 6 ? <li>· and {used.projects.length - 6} more</li> : null}
                </ul>
              ) : null}
            </div>
          ) : null}
        </div>
        <footer className="flex items-center justify-end gap-3 border-t border-ink-700 px-5 py-3">
          <button type="button" onClick={onCancel} className="rounded-lg border border-ink-700 px-3.5 py-1.5 text-[12.5px] text-slate-300 hover:border-slate-500">
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="flex items-center gap-2 rounded-lg bg-red-500/90 px-3.5 py-1.5 text-[12.5px] font-semibold text-white transition hover:bg-red-500"
          >
            <Trash2 size={14} /> Delete
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  )
}
