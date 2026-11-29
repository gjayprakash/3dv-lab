import { Copy, Eye, EyeOff, SlidersHorizontal, Trash2 } from 'lucide-react'
import { useStudioUiStore } from '../../store/useStudioUiStore'
import { useVenueStore } from '../../store/useVenueStore'

const ACTION = 'flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-transform active:scale-90'

/**
 * What can be done to the selected object without leaving the room.
 *
 * The inspector is a screen away on a phone, and duplicating or deleting a
 * piece you are looking at should not cost a round trip through it. The
 * finicky parts — position, rotation, colours — stay in the inspector, which
 * "Edit" opens at the right group.
 */
export function StudioSelectionBar(): React.JSX.Element | null {
  const selectedDecorId = useVenueStore((state) => state.selectedDecorId)
  const decor = useVenueStore((state) => state.decor)
  const duplicateDecor = useVenueStore((state) => state.duplicateDecor)
  const toggleVisibility = useVenueStore((state) => state.toggleDecorVisibility)
  const removeDecor = useVenueStore((state) => state.removeDecor)
  const openSection = useStudioUiStore((state) => state.openSection)

  const selected = decor.find((item) => item.id === selectedDecorId)
  if (!selected) return null

  return (
    <div className="flex items-center gap-1 border-t border-ink-700 bg-ink-900 px-2 py-1.5">
      <span className="min-w-0 flex-1 truncate text-[12.5px] text-slate-200">{selected.name}</span>
      <button type="button" aria-label={selected.visible ? 'Hide' : 'Show'} onClick={() => toggleVisibility(selected.id)} className={ACTION}>
        {selected.visible ? <Eye size={16} /> : <EyeOff size={16} />}
      </button>
      <button type="button" aria-label="Duplicate" onClick={() => duplicateDecor(selected.id)} className={ACTION}>
        <Copy size={16} />
      </button>
      <button type="button" aria-label="Delete" onClick={() => removeDecor(selected.id)} className={`${ACTION} active:text-red-300`}>
        <Trash2 size={16} />
      </button>
      <button
        type="button"
        onClick={() => openSection('selected')}
        className="flex h-11 shrink-0 items-center gap-1.5 rounded-lg border border-ink-700 px-3 text-[12.5px] font-medium text-slate-200 active:scale-95"
      >
        <SlidersHorizontal size={14} /> Edit
      </button>
    </div>
  )
}
