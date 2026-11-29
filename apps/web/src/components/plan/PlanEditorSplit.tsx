import { useCallback, useEffect, useRef } from 'react'
import { useIsMobile } from '../../hooks/useBreakpoint'
import { useStore } from '../../store/useStore'
import { useStudioUiStore } from '../../store/useStudioUiStore'
import { PlanEditor } from './PlanEditor'

/**
 * The editor beside the room, with a divider you can drag.
 *
 * A split rather than a sidebar panel: the studio's panels are a 300 px rail,
 * which is fine for a slider and useless for drawing a building to scale. A
 * split also keeps the 3D scene on screen while the plan is edited, which is
 * the whole argument for editing in 2D — you draw where drawing is precise and
 * watch the result where it reads.
 *
 * Nothing is unmounted when the editor opens: `VenueScene` keeps its WebGL
 * context and its loaded models, and only gets narrower.
 */
export function PlanEditorSplit({ children }: { readonly children: React.ReactNode }): React.JSX.Element {
  const open = useStudioUiStore((state) => state.planEditorOpen)
  const split = useStudioUiStore((state) => state.planEditorSplit)
  const setSplit = useStudioUiStore((state) => state.setPlanEditorSplit)
  const close = useStudioUiStore((state) => state.closePlanEditor)
  const isMobile = useIsMobile()
  const viewMode = useStore((state) => state.viewMode)
  const shell = useRef<HTMLDivElement>(null)
  const dragging = useRef(false)

  // Drawing a plan on a phone is not a smaller version of drawing one on a
  // desktop, it is a different tool. Rather than ship a bad one, close.
  useEffect(() => {
    if (isMobile && open) close()
  }, [isMobile, open, close])

  // The other half of the gate in `openPlanEditor`: walking or touring closes
  // the editor. Every edit replaces the venue's rigid body so the colliders
  // follow the walls, and replacing the body under a walking player is how you
  // fall through a floor.
  useEffect(() => {
    if (open && viewMode !== 'orbit') close()
  }, [open, viewMode, close])

  const onMove = useCallback(
    (event: PointerEvent) => {
      if (!dragging.current) return
      const box = shell.current?.getBoundingClientRect()
      if (!box || box.width === 0) return
      setSplit((event.clientX - box.left) / box.width)
    },
    [setSplit],
  )

  useEffect(() => {
    const stop = (): void => {
      dragging.current = false
      document.body.style.cursor = ''
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', stop)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', stop)
    }
  }, [onMove])

  if (!open || isMobile) return <>{children}</>

  return (
    <div ref={shell} className="flex h-full w-full">
      <div className="min-w-0 shrink-0 overflow-hidden" style={{ width: `${split * 100}%` }}>
        <PlanEditor />
      </div>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the plan editor"
        onPointerDown={() => {
          dragging.current = true
          document.body.style.cursor = 'col-resize'
        }}
        className="w-1 shrink-0 cursor-col-resize bg-ink-700 hover:bg-amber-400/60"
      />
      <div className="relative min-w-0 flex-1">{children}</div>
    </div>
  )
}
