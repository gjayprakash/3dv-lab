import { useCallback, useEffect, useRef, useState } from 'react'
import type { DragEvent, MouseEvent } from 'react'
import { useParams } from 'react-router-dom'
import {
  Clapperboard,
  FileText,
  LoaderCircle,
  MousePointerClick,
  TriangleAlert,
} from 'lucide-react'
import { StudioHeader } from '../components/layout/StudioHeader'
import { StudioViewSwitch } from '../components/layout/StudioViewSwitch'
import { StudioLibrary } from '../components/ui/StudioLibrary'
import { StudioSelectionBar } from '../components/ui/StudioSelectionBar'
import { useStudioUiStore } from '../store/useStudioUiStore'
import { useIsMobile, useIsTouch } from '../hooks/useBreakpoint'
import { useReducedMotion } from '../utils/motion'
import { useDirtyTracking } from '../hooks/useDirtyTracking'
import { useProjectStore } from '../store/useProjectStore'
import type { Vector3Tuple } from '../types'
import { VenueScene } from '../components/venue/VenueScene'
import { PlanEditorSplit } from '../components/plan/PlanEditorSplit'
import { useDecorShortcuts } from '../hooks/useDecorShortcuts'
import type { SurfaceProjector } from '../components/venue/SurfaceProjector'
import { Sidebar } from '../components/ui/Sidebar'
import { DECOR_DND_TYPE } from '../components/ui/ObjectLibrary'
import { useDecorCatalogStore } from '../store/useDecorCatalogStore'
import { isPlaceable } from '../utils/decorCatalog'
import { useStore } from '../store/useStore'
import { useVenueStore } from '../store/useVenueStore'
import { planBounds } from '../utils/wallGeometry'
import { buildTour } from '../utils/cinematicTour'
import { useAutoTour } from '../tour/useAutoTour'

/** Remembered per tab, so the controls hint greets a visit rather than every project. */
const HINT_SEEN = 'venue.studioHintSeen'

function hintAlreadySeen(): boolean {
  try {
    return sessionStorage.getItem(HINT_SEEN) === '1'
  } catch {
    // Private browsing refuses session storage; a hint shown twice is no harm.
    return false
  }
}

function rememberHintSeen(): void {
  try {
    sessionStorage.setItem(HINT_SEEN, '1')
  } catch {
    /* as above */
  }
}

interface WorkspaceProps {
  /** Bumped by the menu's "Reset view"; re-fits the camera to the plan. */
  readonly resetSignal: number
  /** Bumped by the menu's "Show controls"; brings the hint back. */
  readonly hintSignal: number
}

/**
 * One workspace: upload a plan, upload a mood board, theme the room, decorate
 * it, then orbit or walk through the result.
 *
 * Owns the drag/drop plumbing because HTML5 drag events fire on this DOM
 * wrapper, outside the Canvas — the raycast itself is done by a bridge
 * component inside the Canvas via `projectorRef`.
 */
function StudioWorkspace({ resetSignal, hintSignal }: WorkspaceProps): React.JSX.Element {
  const projectorRef = useRef<SurfaceProjector | null>(null)
  const [dropPreview, setDropPreview] = useState<Vector3Tuple | null>(null)
  const isMobile = useIsMobile()
  const isTouch = useIsTouch()
  const reducedMotion = useReducedMotion()
  const [hintShown, setHintShown] = useState(false)
  const mobileView = useStudioUiStore((state) => state.mobileView)
  const setMobileView = useStudioUiStore((state) => state.setMobileView)
  const openSection = useStudioUiStore((state) => state.openSection)

  const wallPaths = useStore((state) => state.wallPaths)
  const viewMode = useStore((state) => state.viewMode)
  const isCrawling = useStore((state) => state.isCrawling)
  const tourShotIndex = useStore((state) => state.tourShotIndex)
  const addDecor = useVenueStore((state) => state.addDecor)
  const updateDecor = useVenueStore((state) => state.updateDecor)
  const pendingDecorId = useVenueStore((state) => state.pendingDecorId)
  const setPendingDecor = useVenueStore((state) => state.setPendingDecor)

  const catalogue = useDecorCatalogStore((state) => state.byId)

  const hasPlan = wallPaths.length > 0
  const pending = pendingDecorId ? catalogue.get(pendingDecorId) : undefined
  const walking = viewMode === 'fps'
  const touring = viewMode === 'cinematic'
  const currentShot = touring
    ? buildTour(wallPaths, planBounds(wallPaths))[tourShotIndex]
    : undefined

  /** Places an item where the cursor points, on the surface it mounts to. */
  const place = useCallback(
    (decorId: string, clientX: number, clientY: number): void => {
      const definition = catalogue.get(decorId)
      if (!definition || !isPlaceable(definition)) return
      const hit = projectorRef.current?.project(clientX, clientY, definition.mount)
      if (!hit) return
      const id = addDecor(decorId, hit.position)
      // Wall pieces are turned to face into the room by the projector.
      if (id && hit.rotationY !== 0) updateDecor(id, { rotationY: hit.rotationY })
    },
    [addDecor, updateDecor, catalogue],
  )

  const handleDragOver = (event: DragEvent<HTMLDivElement>): void => {
    // The camera is on rails during the tour, so a drop has no stable target.
    if (touring || !event.dataTransfer.types.includes(DECOR_DND_TYPE)) return
    // Required, or the drop never fires.
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
    const hit = projectorRef.current?.project(event.clientX, event.clientY, 'floor')
    setDropPreview(hit ? hit.position : null)
  }

  const handleDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault()
    setDropPreview(null)
    if (touring) return
    const decorId =
      event.dataTransfer.getData(DECOR_DND_TYPE) || event.dataTransfer.getData('text/plain')
    if (decorId && catalogue.has(decorId)) place(decorId, event.clientX, event.clientY)
  }

  // Click-to-place: the touch-friendly path, and what an armed card uses.
  const handleClick = (event: MouseEvent<HTMLDivElement>): void => {
    if (!pendingDecorId || walking || touring) return
    place(pendingDecorId, event.clientX, event.clientY)
  }

  useEffect(() => {
    if (!pendingDecorId) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setPendingDecor(null)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [pendingDecorId, setPendingDecor])

  /*
    The controls are worth saying once and then never again: a permanent bar
    reading "Drag to orbit" is furniture after the first second, and on a
    phone it was two wrapped lines of it. Held until a plan exists, because
    until then the upload prompt is the more useful thing to read.
  */
  useEffect(() => {
    if (!hasPlan || hintAlreadySeen()) return
    setHintShown(true)
  }, [hasPlan])

  /*
    Landing a plan is the one action whose result is entirely in the room, so
    the phone goes there to show it rather than leaving the user looking at
    the picker they have just finished with. Watched here instead of inside
    the picker because a plan can arrive from an upload or from the library,
    and both end the same way.
  */
  const lastPlan = useRef(wallPaths)
  useEffect(() => {
    const changed = lastPlan.current !== wallPaths
    lastPlan.current = wallPaths
    if (changed && isMobile && wallPaths.length > 0) setMobileView('model')
  }, [wallPaths, isMobile, setMobileView])

  // "Show controls" in the menu, for anyone who wants it back.
  useEffect(() => {
    if (hintSignal > 0) setHintShown(true)
  }, [hintSignal])

  /*
    Marked seen when it goes away rather than when it appears, so a tab that
    was torn down and rebuilt before anyone could read it — which is exactly
    what React does to every effect in development — has not used up the one
    showing.
  */
  const dismissHint = useCallback((): void => {
    rememberHintSeen()
    setHintShown(false)
  }, [])

  useEffect(() => {
    if (!hintShown) return
    const timer = setTimeout(dismissHint, 4000)
    return () => clearTimeout(timer)
  }, [hintShown, hintSignal, dismissHint])

  const showLibrary = isMobile && mobileView === 'library'

  return (
    <div className="relative flex h-full w-full overflow-hidden bg-ink-950">
      {/* Not hidden with CSS: a collapsed icon strip still cost 56px of a
          390px screen, and the panels have their own home on a phone. */}
      {isMobile ? null : <Sidebar />}

      <main
        className="relative min-w-0 flex-1"
        onDragOver={handleDragOver}
        onDragLeave={() => setDropPreview(null)}
        onDrop={handleDrop}
        onClick={handleClick}
        // Anyone who has started moving the view has read the hint or does not need it.
        onPointerDown={dismissHint}
      >
        <PlanEditorSplit>
          <VenueScene projectorRef={projectorRef} dropPreview={dropPreview} resetSignal={resetSignal} />
        </PlanEditorSplit>

        {/*
          Letterbox bars. Purely presentational, but they make the tour read as
          playback rather than a camera that has stopped responding.
        */}
        {touring ? (
          <>
            <div className="pointer-events-none absolute inset-x-0 top-0 h-[7%] bg-black" />
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[7%] bg-black" />
            <p className="pointer-events-none absolute bottom-[9%] left-6 flex items-center gap-2 text-[12px] font-medium tracking-wide text-white/85">
              <Clapperboard size={14} className="text-amber-400" />
              {currentShot?.label ?? 'Tour'}
            </p>
          </>
        ) : null}

        {/*
          A one-line prompt rather than a centred card: the empty grid stage is
          already orbitable, so the viewport is something to explore, not a
          dialog to dismiss.
        */}
        {!hasPlan && !isMobile ? (
          <p className="pointer-events-none absolute bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full border border-ink-700 bg-ink-900/85 px-3.5 py-1.5 text-[11.5px] text-slate-400">
            <FileText size={13} className="text-amber-400" />
            Upload a vector floor plan PDF to build your venue
          </p>
        ) : null}

        {/* On a phone the tools are a screen away, so the empty room has to
            carry the way out of itself rather than just describing it. */}
        {!hasPlan && isMobile ? (
          <div className="absolute inset-x-6 top-1/2 flex -translate-y-1/2 flex-col items-center gap-3 text-center">
            <FileText size={26} className="text-amber-400" />
            <p className="text-[13px] text-slate-300">
              This venue has no floor plan yet. Its walls are traced from a vector PDF.
            </p>
            <button
              type="button"
              onClick={() => openSection('plan')}
              className="flex min-h-[44px] items-center gap-2 rounded-lg bg-amber-400 px-4 text-[13px] font-semibold text-ink-950 active:scale-95"
            >
              <FileText size={15} /> Upload floor plan
            </button>
          </div>
        ) : null}

        {walking ? (
          <>
            <div
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-1/2 h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-black/60 bg-white/85"
            />
            <p className="pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full border border-ink-700 bg-ink-900/85 px-3.5 py-1.5 text-[11.5px] text-slate-400">
              Click the view to look around{isCrawling ? ' — crawling' : ''}
            </p>
          </>
        ) : null}

        {pending && !walking && !touring ? (
          <div className="absolute top-4 left-1/2 flex max-w-[92%] -translate-x-1/2 items-center gap-2 rounded-full border border-amber-400/50 bg-ink-900/90 py-1.5 pr-1.5 pl-3.5 text-[12px] text-amber-200">
            <MousePointerClick size={14} className="shrink-0" />
            <span className="min-w-0 truncate">
              {isTouch ? 'Tap the floor to place ' : 'Click to place '}
              <strong className="font-semibold">{pending.name}</strong>
            </span>
            {/* A finger has no Esc key, so the way out has to be on screen. */}
            {isTouch ? (
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation()
                  setPendingDecor(null)
                }}
                className="shrink-0 rounded-full border border-amber-400/40 px-2.5 py-1 text-[11.5px] font-medium text-amber-100 active:scale-95"
              >
                Cancel
              </button>
            ) : (
              <span className="shrink-0 pr-2 text-amber-200/60">· Esc to cancel</span>
            )}
          </div>
        ) : null}

        {hintShown && !walking && !touring ? (
          <div
            className={`pointer-events-none absolute bottom-4 left-1/2 max-w-[90vw] -translate-x-1/2 truncate rounded-full border border-ink-700 bg-ink-900/90 px-3.5 py-1.5 text-[11.5px] text-slate-400 ${
              reducedMotion ? '' : 'anim-fade'
            }`}
          >
            {isTouch
              ? 'Drag to orbit · Pinch to zoom · Tap to select'
              : 'Drag to orbit · Scroll to zoom · Click a surface or item to select'}
          </div>
        ) : null}
      </main>

      {showLibrary ? <StudioLibrary /> : null}

      {/* One bottom-anchored stack, so the selection bar sits on the switch
          rather than being positioned against a guess at its height. */}
      {isMobile ? (
        <div className="absolute inset-x-0 bottom-0 z-30 flex flex-col">
          {mobileView === 'model' ? <StudioSelectionBar /> : null}
          <StudioViewSwitch />
        </div>
      ) : null}
    </div>
  )
}


/**
 * Studio route.
 *
 * Loads the project named in the URL, then renders the workspace. The workspace
 * itself is unaware of projects — it reads and writes the same stores it always
 * has, and persistence is layered on top by the header and the dirty tracker.
 */
export function StudioPage(): React.JSX.Element {
  useDecorShortcuts()
  const { id } = useParams<{ id: string }>()
  const status = useProjectStore((state) => state.status)
  const error = useProjectStore((state) => state.error)
  const open = useProjectStore((state) => state.open)
  /*
    Counters rather than booleans: the header asks for the same thing twice in
    a row often enough — reset the view, then reset it again — and a boolean
    that is already true says nothing the second time.
  */
  const [resetSignal, setResetSignal] = useState(0)
  const [hintSignal, setHintSignal] = useState(0)
  const isMobile = useIsMobile()
  const openSection = useStudioUiStore((state) => state.openSection)
  const setMobileView = useStudioUiStore((state) => state.setMobileView)

  /*
    Where a phone opens the studio. A venue with no plan has nothing to look
    at and one obvious next step, so it opens on the library at the plan; a
    venue that has one opens on the room, which is what it is for. Read from
    the store rather than subscribed to, so this settles the question once
    per project instead of following the plan around.
  */
  useEffect(() => {
    if (status !== 'ready' || !isMobile) return
    if (useStore.getState().wallPaths.length === 0) openSection('plan')
    else setMobileView('model')
  }, [status, isMobile, openSection, setMobileView])

  useDirtyTracking()
  // The tour points at the sidebar, which is only worth pointing at once the
  // project is open.
  useAutoTour('studio', status === 'ready')

  useEffect(() => {
    if (id) void open(id)
  }, [id, open])

  return (
    <div className="flex h-full flex-col">
      <StudioHeader
        onResetView={() => setResetSignal((value) => value + 1)}
        onShowControls={() => setHintSignal((value) => value + 1)}
      />

      <div className="relative min-h-0 flex-1">
        {status === 'loading' ? (
          <div className="absolute inset-0 z-10 flex items-center justify-center gap-2 bg-ink-950 text-[13px] text-slate-500">
            <LoaderCircle size={18} className="animate-spin" /> Opening project…
          </div>
        ) : null}

        {status === 'error' ? (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-ink-950">
            <p className="flex items-center gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-3 text-[13px] text-red-200">
              <TriangleAlert size={16} /> {error ?? 'Could not open that project.'}
            </p>
          </div>
        ) : null}

        <StudioWorkspace resetSignal={resetSignal} hintSignal={hintSignal} />
      </div>
    </div>
  )
}
