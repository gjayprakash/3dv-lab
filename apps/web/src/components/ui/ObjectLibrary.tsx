import { useMemo, useState } from 'react'
import { Armchair, Flower2, Lamp, Landmark, Layers, Martini, PartyPopper, Search, Shapes, Sparkles, Table2, Trees, TriangleAlert, Upload, Wind } from 'lucide-react'
import { DECOR_CATEGORIES } from '@venue/shared'
import type { DecorCategory, DecorDefinition } from '../../types/venue'
import { useIsMobile } from '../../hooks/useBreakpoint'
import { useDecorCatalogStore } from '../../store/useDecorCatalogStore'
import { useStudioUiStore } from '../../store/useStudioUiStore'
import { useVenueStore } from '../../store/useVenueStore'
import { MOUNT_LABEL } from '../../utils/decorCatalog'
import { DecorCredits } from './DecorCredits'
import { DecorUploadModal } from './DecorUploadModal'

/** Drag payload key, so unrelated drops onto the canvas are ignored. */
export const DECOR_DND_TYPE = 'application/x-venue-decor'

export const CATEGORY_ICONS: Record<DecorCategory, typeof Armchair> = {
  seating: Armchair,
  tables: Table2,
  structures: Landmark,
  florals: Flower2,
  greenery: Trees,
  drapery: Wind,
  lighting: Lamp,
  flooring: Layers,
  stations: Martini,
  props: PartyPopper,
  other: Shapes,
}

/** The category chips plus "Mine": the user's own uploads, whatever their category. */
type Filter = DecorCategory | 'all' | 'mine'

function DecorGlyph({ item }: { readonly item: DecorDefinition }): React.JSX.Element {
  const Icon = CATEGORY_ICONS[item.category]
  const tint = item.slots[0]?.defaultColor ?? '#e0b64a'
  // An upload has the picture the modal took of it; a default is drawn by its category.
  if (item.thumbnailUrl) {
    return <img src={item.thumbnailUrl} alt="" loading="lazy" className="h-8 w-8 shrink-0 rounded-md border border-ink-600 bg-ink-900 object-cover" />
  }
  return (
    <span
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-ink-600"
      style={{ backgroundColor: `${tint}22`, color: tint }}
    >
      <Icon size={16} />
    </span>
  )
}

/**
 * The mood-board object palette.
 *
 * Items the uploaded board's text hinted at are pinned to the top under a
 * "Suggested" heading, so the board drives the library rather than the user
 * hunting through a flat list. The user's own models are uploaded from here
 * too, so adding a piece does not mean leaving the room.
 */
export function ObjectLibrary(): React.JSX.Element {
  const suggestedIds = useVenueStore((state) => state.moodBoard.suggestedDecorIds)
  const pendingDecorId = useVenueStore((state) => state.pendingDecorId)
  const setPendingDecor = useVenueStore((state) => state.setPendingDecor)
  const catalogue = useDecorCatalogStore((state) => state.items)
  const catalogueStatus = useDecorCatalogStore((state) => state.status)
  const catalogueError = useDecorCatalogStore((state) => state.error)
  const isMobile = useIsMobile()
  const setMobileView = useStudioUiStore((state) => state.setMobileView)

  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const [uploadOpen, setUploadOpen] = useState(false)

  const { suggested, rest } = useMemo(() => {
    const needle = query.trim().toLowerCase()
    const visible = catalogue.filter((item) => {
      const matchesFilter = filter === 'all' || (filter === 'mine' ? item.ownerId !== null : item.category === filter)
      const matchesQuery = needle === '' || item.name.toLowerCase().includes(needle)
      return matchesFilter && matchesQuery
    })
    const suggestedSet = new Set(suggestedIds)
    return {
      suggested: visible.filter((item) => suggestedSet.has(item.id)),
      rest: visible.filter((item) => !suggestedSet.has(item.id)),
    }
  }, [catalogue, filter, query, suggestedIds])

  const renderCard = (item: DecorDefinition): React.JSX.Element => {
    const armed = pendingDecorId === item.id
    return (
      <button
        key={item.id}
        type="button"
        draggable
        onDragStart={(event) => {
          event.dataTransfer.setData(DECOR_DND_TYPE, item.id)
          // Plain text too: some browsers normalise custom types on dragover.
          event.dataTransfer.setData('text/plain', item.id)
          event.dataTransfer.effectAllowed = 'copy'
        }}
        // Click arms the item; the next click in the room places it. Keeps the
        // library usable on touch, where HTML5 drag never fires. On a phone
        // the room is a screen away, so arming also goes there — an armed
        // item with the room hidden is a state nobody can act on.
        onClick={() => {
          setPendingDecor(armed ? null : item.id)
          if (!armed && isMobile) setMobileView('model')
        }}
        title={`${item.name} — ${item.footprint[0]} x ${item.footprint[1]} m, ${MOUNT_LABEL[item.mount]}`}
        className={`flex cursor-grab items-center gap-2 rounded-lg border p-2 text-left transition active:cursor-grabbing ${
          armed
            ? 'border-amber-400 bg-amber-400/10'
            : 'border-ink-700 bg-ink-950 hover:border-amber-400/50 hover:bg-ink-800'
        }`}
      >
        <DecorGlyph item={item} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[12px] font-medium text-slate-100">{item.name}</span>
          <span className="block text-[10.5px] text-slate-500">
            {MOUNT_LABEL[item.mount]} · {item.footprint[0]} x {item.footprint[1]} m
          </span>
        </span>
      </button>
    )
  }

  return (
    <div className="flex flex-col gap-2.5">
      <button
        type="button"
        onClick={() => setUploadOpen(true)}
        className="flex items-center gap-2 rounded-lg border border-dashed border-ink-600 bg-ink-950 p-2 text-left text-slate-400 transition hover:border-amber-400/60 hover:text-slate-200"
      >
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-ink-600 text-amber-400">
          <Upload size={15} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[12px] font-medium text-slate-100">Upload object</span>
          <span className="block text-[10.5px] text-slate-500">A .glb model of your own, at real size</span>
        </span>
      </button>
      <DecorUploadModal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        // The new piece is under "Mine", so that is where the library goes.
        onUploaded={() => setFilter('mine')}
      />

      <label className="relative block">
        <Search size={13} className="absolute top-1/2 left-2.5 -translate-y-1/2 text-slate-500" />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search decor"
          className="w-full rounded-md border border-ink-600 bg-ink-950 py-1.5 pr-2 pl-7 text-[12px] text-slate-100 outline-none placeholder:text-slate-500 focus:border-amber-400"
        />
      </label>

      <div className="flex flex-wrap gap-1">
        {(['all', 'mine', ...DECOR_CATEGORIES.map((entry) => entry.id)] as const).map((id) => {
          const label = id === 'all' ? 'All' : id === 'mine' ? 'Mine' : DECOR_CATEGORIES.find((e) => e.id === id)?.label
          const active = filter === id
          return (
            <button
              key={id}
              type="button"
              onClick={() => setFilter(id)}
              className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                active ? 'bg-amber-400 text-ink-950' : 'bg-ink-950 text-slate-400 hover:text-slate-100'
              }`}
            >
              {label}
            </button>
          )
        })}
      </div>

      {catalogueStatus === 'loading' && catalogue.length === 0 ? (
        // Shaped like the cards, so the panel does not jump when they land.
        <div aria-hidden="true" className="flex flex-col gap-1.5">
          {Array.from({ length: 5 }, (_, index) => (
            <div key={index} className="flex items-center gap-2 rounded-lg border border-ink-700 bg-ink-950 p-2">
              <div className="skeleton h-8 w-8 rounded-md" />
              <div className="flex flex-1 flex-col gap-1.5">
                <div className="skeleton h-2.5 w-2/3 rounded" />
                <div className="skeleton h-2 w-1/3 rounded" />
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {catalogueError ? (
        <p className="flex items-start gap-2 rounded-md border border-red-500/40 bg-red-500/10 px-2.5 py-2 text-[11.5px] text-red-200">
          <TriangleAlert size={14} className="mt-px shrink-0" /> {catalogueError}
        </p>
      ) : null}

      {suggested.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          <span className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-amber-400 uppercase">
            <Sparkles size={12} /> From your mood board
          </span>
          <div className="flex flex-col gap-1.5">{suggested.map(renderCard)}</div>
        </div>
      ) : null}

      <div className="flex flex-col gap-1.5">
        {suggested.length > 0 ? (
          <span className="text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
            All decor
          </span>
        ) : null}
        <div className="flex flex-col gap-1.5">{rest.map(renderCard)}</div>
        {filter === 'mine' && rest.length === 0 && suggested.length === 0 && catalogueStatus === 'ready' ? (
          <p className="rounded-lg border border-ink-700 bg-ink-950 px-3 py-4 text-center text-[11.5px] text-slate-500">
            Nothing of yours yet. Upload a .glb above and it appears here.
          </p>
        ) : null}
      </div>

      <p className="text-[11px] text-slate-500">
        {pendingDecorId
          ? 'Click in the room to place, or press Esc to cancel.'
          : 'Drag a card into the room, or click it then click where it goes.'}
      </p>

      <DecorCredits />
    </div>
  )
}
