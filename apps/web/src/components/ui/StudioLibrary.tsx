import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { useStore } from '../../store/useStore'
import { useStudioUiStore } from '../../store/useStudioUiStore'
import { useVenueStore } from '../../store/useVenueStore'
import { PanelErrorBoundary } from './PanelErrorBoundary'
import { STUDIO_SECTIONS, panelsOf } from './studioSections'
import type { StudioSection, StudioSectionId } from './studioSections'

function Group({
  section,
  open,
  onToggle,
  children,
}: {
  readonly section: StudioSection
  readonly open: boolean
  readonly onToggle: () => void
  readonly children: ReactNode
}): React.JSX.Element {
  const Icon = section.icon
  return (
    <section className="overflow-hidden rounded-xl border border-ink-700 bg-ink-850">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex min-h-[52px] w-full items-center gap-2.5 px-3.5 text-left"
      >
        <ChevronRight size={16} className={`text-slate-500 transition-transform duration-300 ${open ? 'rotate-90' : ''}`} />
        <Icon size={16} className="text-amber-400" />
        <span className="flex-1 text-[13px] font-semibold text-slate-200">{section.title}</span>
      </button>
      {/* Kept mounted and collapsed to zero rows, so opening and closing both
          animate, and so a panel mid-upload is not torn down by a tap. */}
      <div className="collapsible" data-open={open}>
        <div>
          <div className="border-t border-ink-700 p-3">{children}</div>
        </div>
      </div>
    </section>
  )
}

/**
 * Every studio tool on a phone, stacked full width over the room.
 *
 * Drawn above the canvas rather than instead of it: unmounting the canvas
 * would drop the WebGL context, and browsers keep only a handful, so coming
 * back would mean rebuilding every geometry and re-uploading every texture.
 * Kept out of the canvas's own DOM wrapper as well, so a tap in here can
 * never reach the place-an-object handler underneath.
 */
export function StudioLibrary(): React.JSX.Element {
  const focusSection = useStudioUiStore((state) => state.focusSection)
  const clearFocus = useStudioUiStore((state) => state.clearFocus)
  const clearPlan = useStore((state) => state.clearPlan)
  const clearMoodBoard = useVenueStore((state) => state.clearMoodBoard)
  const selectedDecorId = useVenueStore((state) => state.selectedDecorId)

  // The plan is what an empty project needs first, and what every other group
  // depends on; it is the one worth having open on arrival.
  const [open, setOpen] = useState<StudioSectionId | null>('plan')
  const nodes = useRef(new Map<StudioSectionId, HTMLDivElement | null>())

  useEffect(() => {
    if (!focusSection) return
    setOpen(focusSection)
    // After the expand has been committed, so the group is its full height and
    // the scroll lands where the content will actually be.
    const frame = requestAnimationFrame(() => {
      nodes.current.get(focusSection)?.scrollIntoView({ block: 'start', behavior: 'smooth' })
    })
    clearFocus()
    return () => cancelAnimationFrame(frame)
  }, [focusSection, clearFocus])

  return (
    <div
      // Clears the switch pinned below it, so the last group is reachable.
      className="absolute inset-0 z-20 overflow-y-auto bg-ink-950 p-3 pb-switch"
    >
      <div className="flex flex-col gap-2.5">
        {STUDIO_SECTIONS.map((section) => {
          const panels = panelsOf(section)
          return (
            <div
              key={section.id}
              ref={(node) => {
                nodes.current.set(section.id, node)
              }}
            >
              <Group
                section={section}
                open={open === section.id}
                onToggle={() => setOpen((current) => (current === section.id ? null : section.id))}
              >
                {section.id === 'selected' && !selectedDecorId ? (
                  <p className="py-2 text-center text-[12px] text-slate-500">
                    Nothing selected. Tap an object in the room to edit it.
                  </p>
                ) : (
                  <div className="flex flex-col gap-4">
                    {panels.map(({ id, title, Component, boundary, reset }) => (
                      <div key={id} className="flex flex-col gap-2">
                        {/* Only when a group holds more than one tool: a lone
                            panel under its own group's heading reads as a
                            heading printed twice. */}
                        {panels.length > 1 ? (
                          <span className="text-[10.5px] font-semibold tracking-wider text-slate-500 uppercase">{title}</span>
                        ) : null}
                        {boundary ? (
                          <PanelErrorBoundary title={boundary} onReset={reset === 'plan' ? clearPlan : reset === 'moodBoard' ? clearMoodBoard : undefined}>
                            <Component />
                          </PanelErrorBoundary>
                        ) : (
                          <Component />
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </Group>
            </div>
          )
        })}
      </div>
    </div>
  )
}
