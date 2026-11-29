import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ChevronRight, PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useStore } from '../../store/useStore'
import { useVenueStore } from '../../store/useVenueStore'
import { PanelErrorBoundary } from './PanelErrorBoundary'
import { STUDIO_PANELS } from './studioSections'

interface SectionProps {
  readonly title: string
  readonly icon: LucideIcon
  readonly children: ReactNode
  readonly defaultOpen?: boolean
  readonly badge?: number
  /**
   * Bumping this opens the section. Used to reveal theming and decor the moment
   * a mood board is applied, without taking control of the section away — the
   * user can still collapse it again afterwards.
   */
  readonly openSignal?: number
  /** `data-tour` value, so the guided tour can spotlight this panel. */
  readonly tourId?: string
}

function Section({
  title,
  icon: Icon,
  children,
  defaultOpen = true,
  badge,
  openSignal = 0,
  tourId,
}: SectionProps): React.JSX.Element {
  const [open, setOpen] = useState(defaultOpen)
  const lastSignal = useRef(openSignal)

  useEffect(() => {
    if (openSignal !== lastSignal.current) {
      lastSignal.current = openSignal
      setOpen(true)
    }
  }, [openSignal])
  return (
    /* `shrink-0` matters: these are flex children of a scrolling column, and
       without it a tall stack is compressed below its own content instead of
       overflowing — the rail silently crushes panels rather than scrolling. */
    <section
      data-tour={tourId}
      className="shrink-0 overflow-hidden rounded-xl border border-ink-700 bg-ink-850 transition-colors duration-200 hover:border-ink-600"
    >
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="group flex w-full items-center gap-2 px-3 py-2.5 text-left transition-colors hover:bg-ink-800/50"
      >
        {/* One chevron that rotates, rather than swapping two icons: the
            rotation carries the state change, and swapping cannot animate. */}
        <ChevronRight
          size={14}
          className={`text-slate-500 transition-transform duration-300 ${open ? 'rotate-90' : ''}`}
        />
        <Icon
          size={14}
          className="text-amber-400 transition-transform duration-200 group-hover:scale-110"
        />
        <span className="flex-1 text-[11px] font-semibold tracking-wider text-slate-300 uppercase">
          {title}
        </span>
        {badge !== undefined && badge > 0 ? (
          <span className="anim-pop rounded-full bg-ink-950 px-2 py-0.5 text-[10.5px] text-slate-300">
            {badge}
          </span>
        ) : null}
      </button>
      {/* Kept mounted and collapsed to zero rows, so opening and closing both
          animate. Unmounting the panel would make the close instant. */}
      <div className="collapsible" data-open={open}>
        <div>
          <div className="border-t border-ink-700 p-3">{children}</div>
        </div>
      </div>
    </section>
  )
}

/** The single control rail: plan, mood board, view, theming, AI decorate, decor, inspector. */
export function Sidebar(): React.JSX.Element {
  const [collapsed, setCollapsed] = useState(false)
  const wallCount = useStore((state) => state.wallPaths.length)
  const decorCount = useVenueStore((state) => state.decor.length)
  const moodBoardId = useVenueStore((state) => state.moodBoard.id)
  const clearMoodBoard = useVenueStore((state) => state.clearMoodBoard)
  const clearPlan = useStore((state) => state.clearPlan)

  // Applying a board is the moment theming becomes useful, so the panels that
  // act on it are revealed rather than left for the user to hunt for.
  const [revealSignal, setRevealSignal] = useState(0)
  useEffect(() => {
    if (moodBoardId) setRevealSignal((value) => value + 1)
  }, [moodBoardId])

  if (collapsed) {
    return (
      <aside className="anim-slide-in-left flex w-12 shrink-0 flex-col items-center gap-3 border-r border-ink-700 bg-ink-900 py-3">
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          title="Expand sidebar"
          aria-label="Expand sidebar"
          className="rounded-md p-1.5 text-slate-400 transition-all duration-200 hover:bg-ink-800 hover:text-amber-400 active:scale-90"
        >
          <PanelLeftOpen size={18} />
        </button>
        <div className="flex flex-col items-center gap-3 text-slate-600">
          {STUDIO_PANELS.map(({ id, icon: Icon }) => (
            <Icon key={id} size={16} />
          ))}
        </div>
      </aside>
    )
  }

  return (
    <aside className="flex w-[330px] shrink-0 flex-col gap-2.5 overflow-y-auto border-r border-ink-700 bg-ink-900 p-3">
      <div className="flex items-center justify-end">
        <button
          type="button"
          onClick={() => setCollapsed(true)}
          title="Collapse sidebar"
          aria-label="Collapse sidebar"
          className="rounded-md p-1.5 text-slate-500 transition-all duration-200 hover:bg-ink-800 hover:text-slate-200 active:scale-90"
        >
          <PanelLeftClose size={16} />
        </button>
      </div>

      {/*
        One panel per entry, in the list's own order. The rail keeps all eight
        because it has the room for them; the phone's library groups the same
        entries into four. Both read one list, so neither can quietly lose a
        tool the other has.
      */}
      {STUDIO_PANELS.map((panel) => {
        const { id, title, icon, Component, badge, closed, revealOnMoodBoard, tourId, boundary, reset } = panel
        const content = boundary ? (
          <PanelErrorBoundary title={boundary} onReset={reset === 'plan' ? clearPlan : reset === 'moodBoard' ? clearMoodBoard : undefined}>
            <Component />
          </PanelErrorBoundary>
        ) : (
          <Component />
        )
        return (
          <Section
            key={id}
            title={title}
            icon={icon}
            badge={badge === 'walls' ? wallCount : badge === 'decor' ? decorCount : undefined}
            defaultOpen={!closed}
            openSignal={revealOnMoodBoard ? revealSignal : 0}
            tourId={tourId}
          >
            {content}
          </Section>
        )
      })}
    </aside>
  )
}
