import { Box, Layers } from 'lucide-react'
import { useStudioUiStore } from '../../store/useStudioUiStore'

const OPTIONS = [
  { view: 'library' as const, label: 'Library', Icon: Layers },
  { view: 'model' as const, label: 'Model', Icon: Box },
]

/**
 * The phone's two halves of the studio: the tools, or the room.
 *
 * A segmented control in the same shape as the view-mode group in the rail,
 * so the two read as one system rather than two conventions. Pinned to the
 * bottom edge because it is the one control that is always relevant, and
 * because that is where a thumb is.
 */
export function StudioViewSwitch(): React.JSX.Element {
  const mobileView = useStudioUiStore((state) => state.mobileView)
  const setMobileView = useStudioUiStore((state) => state.setMobileView)

  return (
    <nav
      aria-label="Studio view"
      // The strip below the last row is the phone's home indicator; padding it
      // keeps the control off the gesture area without faking a taller bar.
      className="shrink-0 border-t border-ink-700 bg-ink-900 pb-safe-b"
    >
      <div className="flex h-14 items-center gap-1 p-1.5" role="group">
        {OPTIONS.map(({ view, label, Icon }) => (
          <button
            key={view}
            type="button"
            onClick={() => setMobileView(view)}
            aria-pressed={mobileView === view}
            className={`flex h-full flex-1 items-center justify-center gap-2 rounded-lg text-[13px] font-medium transition ${
              mobileView === view ? 'bg-amber-400 text-ink-950' : 'text-slate-400 active:text-slate-100'
            }`}
          >
            <Icon size={16} /> {label}
          </button>
        ))}
      </div>
    </nav>
  )
}
