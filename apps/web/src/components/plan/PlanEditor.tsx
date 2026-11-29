import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { DoorOpen, Eraser, Maximize2, MousePointer2, PenLine, Redo2, Square, Undo2, X } from 'lucide-react'
import type { OpeningKind } from '@venue/shared'
import { useStore } from '../../store/useStore'
import { useVenueStore } from '../../store/useVenueStore'
import { useDecorCatalogStore } from '../../store/useDecorCatalogStore'
import { useStudioUiStore } from '../../store/useStudioUiStore'
import type { Point2D, WallPath } from '../../types'
import { fitTo, gridSpacing, panBy, toPlan, zoomAt } from '../../utils/plan/viewport'
import type { Viewport } from '../../utils/plan/viewport'
import { snap } from '../../utils/plan/snap'
import type { SnapResult } from '../../utils/plan/snap'
import { fractionAlong, hitTest, openingAt } from '../../utils/plan/hitTest'
import { revalidate } from '../../utils/plan/revalidate'
import { drawScene } from './planEditorScene'

/**
 * The 2D plan editor.
 *
 * Every change goes through the store's operations, never through a hand-built
 * `wallPaths` array — that is the only thing keeping undo honest, and a
 * component that assembles its own array silently opts out of it.
 *
 * Drawing happens on an animation frame rather than per pointer event: a
 * pointer can fire far faster than the display refreshes, and redrawing per
 * event is work thrown away. Pointer handlers write to a ref and ask for a
 * frame; the frame reads the ref.
 */

type Tool = 'select' | 'wall' | 'opening' | 'room' | 'erase'

const TOOLS: readonly { id: Tool; icon: typeof MousePointer2; key: string; title: string }[] = [
  { id: 'select', icon: MousePointer2, key: 'V', title: 'Select — drag a corner or a wall' },
  { id: 'wall', icon: PenLine, key: 'W', title: 'Wall — click to draw, double-click or Esc to finish' },
  { id: 'opening', icon: DoorOpen, key: 'O', title: 'Opening — click a wall to cut a doorway' },
  { id: 'room', icon: Square, key: 'R', title: 'Room — drag a rectangle' },
  { id: 'erase', icon: Eraser, key: 'E', title: 'Erase — click a wall or an opening' },
]

const OPENING_KINDS: readonly OpeningKind[] = ['entrance', 'door', 'arch']
/** How near a click has to be to pick something, in screen pixels. */
const PICK_PX = 10

interface Drag {
  readonly kind: 'pan' | 'point' | 'wall' | 'rect'
  readonly pathId?: string
  readonly pointIndex?: number
  /** Where the drag began, in plan space, for a translate. */
  readonly from: Point2D
  readonly origin: readonly Point2D[]
  readonly screen: Point2D
  /** The whole plan as it was when the drag started, for revalidation. */
  readonly before: readonly WallPath[]
}

export function PlanEditor(): React.JSX.Element {
  const wallPaths = useStore((state) => state.wallPaths)
  const { addWall, updateWallPoints, deleteWall, addOpening, deleteOpening, addRoom, undo, redo, commitEdit } =
    useStore.getState()
  const canUndo = useStore((state) => state.canUndo)
  const canRedo = useStore((state) => state.canRedo)
  const close = useStudioUiStore((state) => state.closePlanEditor)

  const shell = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const frame = useRef<number | null>(null)

  const [tool, setTool] = useState<Tool>('select')
  const [kind, setKind] = useState<OpeningKind>('door')
  const [view, setView] = useState<Viewport>({ scale: 24, centre: { x: 0, y: 0 }, width: 1, height: 1 })
  // Shared with the 3D gizmos, so picking a wall in either view picks it in both.
  const selected = useStudioUiStore((state) => state.selectedWalls)
  const setSelected = useStudioUiStore((state) => state.setSelectedWalls)
  const toggleSelected = useStudioUiStore((state) => state.toggleSelectedWall)
  const [draft, setDraft] = useState<Point2D[] | null>(null)

  // Written by pointer handlers, read by the frame. Not state: a redraw per
  // pointer event is the thing this avoids.
  const live = useRef<{ cursor: Point2D | null; snap: SnapResult | null; rect: Drag | null; hoverId: string | null }>({
    cursor: null, snap: null, rect: null, hoverId: null,
  })
  const drag = useRef<Drag | null>(null)
  const noSnap = useRef(false)

  const paint = useCallback(() => {
    frame.current = null
    const context = canvas.current?.getContext('2d')
    if (!context) return
    const ratio = window.devicePixelRatio || 1
    const element = canvas.current as HTMLCanvasElement
    const width = Math.max(1, Math.round(view.width * ratio))
    const height = Math.max(1, Math.round(view.height * ratio))
    if (element.width !== width || element.height !== height) {
      element.width = width
      element.height = height
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0)
    drawScene(context, {
      view,
      paths: wallPaths,
      selected,
      hoverId: live.current.hoverId,
      draft: draft && live.current.cursor ? [...draft, live.current.snap?.point ?? live.current.cursor] : null,
      snap: live.current.snap,
      rect: live.current.rect ? { from: live.current.rect.from, to: live.current.snap?.point ?? live.current.cursor ?? live.current.rect.from } : null,
    })
  }, [view, wallPaths, selected, draft])

  const invalidate = useCallback(() => {
    if (frame.current === null) frame.current = requestAnimationFrame(paint)
  }, [paint])

  useEffect(() => {
    invalidate()
    return () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current)
      frame.current = null
    }
  }, [invalidate])

  // Measured on the canvas itself, not on its parent.
  //
  // `toPlan` divides by `view.width`/`view.height` and `planAt` reads the
  // canvas's own bounding rect; if those two disagree by a pixel every click
  // lands somewhere else, and if they disagree by sixty — which they did, the
  // parent being taller than the window — dragging a corner throws it across
  // the plan. One element, one measurement.
  useEffect(() => {
    const element = canvas.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => {
      const box = entry?.contentRect
      if (!box) return
      setView((current) =>
        current.width === box.width && current.height === box.height
          ? current
          : { ...current, width: box.width, height: box.height },
      )
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const fit = useCallback(() => {
    setView((current) => fitTo(wallPaths, current.width, current.height))
  }, [wallPaths])

  // Frame the plan once it and the canvas both have a size.
  const framed = useRef(false)
  useEffect(() => {
    if (framed.current || view.width <= 1 || wallPaths.length === 0) return
    framed.current = true
    fit()
  }, [fit, view.width, wallPaths.length])

  /** What an edit did to the scene. Nothing acts on it yet; prompt D will. */
  const report = useCallback((before: readonly WallPath[]) => {
    const after = useStore.getState().wallPaths
    if (before === after) return
    const result = revalidate({
      before,
      after,
      decor: useVenueStore.getState().decor,
      catalogue: useDecorCatalogStore.getState().items.map((item) => ({
        ...item,
        slots: item.slots.map((slot) => slot.id),
        emitsLight: item.emitsLight === true,
      })),
    })
    if (result.conflicts.length > 0 || result.roomsBefore !== result.roomsAfter) {
      // eslint-disable-next-line no-console -- the conflict UI is prompt D; until then this is how it is seen.
      console.info('[plan] revalidation', result)
    }
  }, [])

  const planAt = useCallback(
    (event: React.PointerEvent | React.MouseEvent): Point2D => {
      const box = canvas.current?.getBoundingClientRect()
      if (!box) return { x: 0, y: 0 }
      return toPlan(view, { x: event.clientX - box.left, y: event.clientY - box.top })
    },
    [view],
  )

  const resolve = useCallback(
    (at: Point2D, anchor: Point2D | null, exclude?: ReadonlySet<string>): SnapResult =>
      snap(at, {
        paths: wallPaths,
        scale: view.scale,
        grid: gridSpacing(view.scale),
        anchor,
        enabled: !noSnap.current,
        ...(exclude ? { exclude } : {}),
      }),
    [wallPaths, view.scale],
  )

  const onPointerDown = (event: React.PointerEvent): void => {
    ;(event.target as Element).setPointerCapture?.(event.pointerId)
    const at = planAt(event)
    const radius = PICK_PX / view.scale
    const snapped = resolve(at, draft?.[draft.length - 1] ?? null)

    // Middle button or space-drag pans, whatever the tool.
    if (event.button === 1 || event.altKey) {
      drag.current = { kind: 'pan', from: at, origin: [], screen: { x: event.clientX, y: event.clientY }, before: wallPaths }
      return
    }

    if (tool === 'wall') {
      setDraft((current) => [...(current ?? []), snapped.point])
      return
    }

    if (tool === 'room') {
      drag.current = { kind: 'rect', from: snapped.point, origin: [], screen: { x: event.clientX, y: event.clientY }, before: wallPaths }
      live.current.rect = drag.current
      return
    }

    if (tool === 'opening') {
      const hit = hitTest(wallPaths, at, radius)
      const path = hit && wallPaths.find((entry) => entry.id === hit.pathId)
      if (path) {
        const before = wallPaths
        // Cut from where the user pointed, so the gap is centred on the click.
        const t = fractionAlong(path, snapped.point)
        addOpening(path.id, { kind, t: Math.max(0.001, Math.min(0.999, t)) })
        report(before)
      }
      return
    }

    if (tool === 'erase') {
      const before = wallPaths
      const opening = openingAt(wallPaths, at, radius * 1.5)
      if (opening) deleteOpening(opening.pathId, opening.index)
      else {
        const hit = hitTest(wallPaths, at, radius)
        if (hit) deleteWall(hit.pathId)
      }
      report(before)
      return
    }

    // Select.
    const hit = hitTest(wallPaths, at, radius)
    if (!hit) {
      if (!event.shiftKey) setSelected([])
      drag.current = { kind: 'pan', from: at, origin: [], screen: { x: event.clientX, y: event.clientY }, before: wallPaths }
      return
    }
    toggleSelected(hit.pathId, event.shiftKey)
    const path = wallPaths.find((entry) => entry.id === hit.pathId)
    if (!path) return
    drag.current = {
      kind: hit.pointIndex !== null ? 'point' : 'wall',
      pathId: hit.pathId,
      ...(hit.pointIndex !== null ? { pointIndex: hit.pointIndex } : {}),
      from: at,
      origin: path.points.map((point) => ({ ...point })),
      screen: { x: event.clientX, y: event.clientY },
      before: wallPaths,
    }
  }

  const onPointerMove = (event: React.PointerEvent): void => {
    const at = planAt(event)
    live.current.cursor = at
    const active = drag.current

    if (active?.kind === 'pan') {
      setView((current) => panBy(current, event.clientX - active.screen.x, event.clientY - active.screen.y))
      drag.current = { ...active, screen: { x: event.clientX, y: event.clientY } }
      return
    }

    const anchor = draft?.[draft.length - 1] ?? (active?.kind === 'rect' ? active.from : null)
    const exclude = active?.pathId ? new Set([active.pathId]) : undefined
    live.current.snap = resolve(at, anchor, exclude)

    if (active?.kind === 'point' && active.pathId && active.pointIndex !== undefined) {
      const points = active.origin.map((point) => ({ ...point }))
      points[active.pointIndex] = live.current.snap.point
      updateWallPoints(active.pathId, points)
    } else if (active?.kind === 'wall' && active.pathId) {
      const dx = at.x - active.from.x
      const dy = at.y - active.from.y
      updateWallPoints(active.pathId, active.origin.map((point) => ({ x: point.x + dx, y: point.y + dy })))
    } else if (!active) {
      const hit = hitTest(wallPaths, at, PICK_PX / view.scale)
      live.current.hoverId = hit?.pathId ?? null
    }
    invalidate()
  }

  const onPointerUp = (): void => {
    const active = drag.current
    drag.current = null

    if (active?.kind === 'rect' && live.current.snap) {
      const to = live.current.snap.point
      const width = Math.abs(to.x - active.from.x)
      const depth = Math.abs(to.y - active.from.y)
      live.current.rect = null
      // A flick of the wrist is not a room.
      if (width > 0.5 && depth > 0.5) {
        addRoom({ x: Math.min(active.from.x, to.x), y: Math.min(active.from.y, to.y), width, depth })
        report(active.before)
      }
    }

    if (active?.kind === 'point' || active?.kind === 'wall') {
      // Ends the run of moves, so this drag is one undo and the next is another.
      commitEdit()
      report(active.before)
    }
    live.current.rect = null
    invalidate()
  }

  const finishWall = useCallback(() => {
    // Deliberately not inside a `setDraft` updater. An updater must be pure —
    // React calls it twice in development to prove it — and a wall was being
    // added twice for every one drawn.
    //
    // A double-click lands two pointer events before the dblclick, so the last
    // point arrives two or three times over. Consecutive duplicates are
    // dropped rather than saved as a zero-length segment.
    const points: Point2D[] = []
    for (const point of draft ?? []) {
      const last = points[points.length - 1]
      if (last && Math.hypot(point.x - last.x, point.y - last.y) < 1e-6) continue
      points.push(point)
    }
    setDraft(null)
    if (points.length < 2) return
    const before = useStore.getState().wallPaths
    addWall(points)
    report(before)
  }, [addWall, draft, report])

  const onWheel = (event: React.WheelEvent): void => {
    const box = canvas.current?.getBoundingClientRect()
    if (!box) return
    setView((current) =>
      zoomAt(current, Math.pow(0.999, event.deltaY), { x: event.clientX - box.left, y: event.clientY - box.top }),
    )
  }

  // Shortcuts. Bound to the window so they work wherever the pointer is, and
  // ignored while something is being typed into.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return
      if (event.key === 'Alt') noSnap.current = true

      const meta = event.metaKey || event.ctrlKey
      if (meta && event.key.toLowerCase() === 'z') {
        event.preventDefault()
        if (event.shiftKey) redo()
        else undo()
        return
      }
      if (event.key === 'Escape') {
        setDraft(null)
        setSelected([])
        return
      }
      if (event.key === 'Delete' || event.key === 'Backspace') {
        if (selected.size === 0) return
        event.preventDefault()
        const before = useStore.getState().wallPaths
        for (const id of selected) deleteWall(id)
        setSelected([])
        report(before)
        return
      }
      const chosen = TOOLS.find((entry) => entry.key.toLowerCase() === event.key.toLowerCase())
      if (chosen) {
        setDraft(null)
        setTool(chosen.id)
      }
    }
    const onKeyUp = (event: KeyboardEvent): void => {
      if (event.key === 'Alt') noSnap.current = false
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKeyUp)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onKeyUp)
    }
  }, [redo, undo, deleteWall, selected, report, setSelected])

  const zoomLabel = useMemo(() => `${Math.round(view.scale)} px/m`, [view.scale])

  return (
    <div className="flex h-full w-full flex-col bg-ink-950">
      <div className="flex items-center gap-1 border-b border-ink-700 px-2 py-1.5">
        {TOOLS.map(({ id, icon: Icon, key, title }) => (
          <button
            key={id}
            type="button"
            title={`${title}  (${key})`}
            aria-pressed={tool === id}
            onClick={() => {
              setDraft(null)
              setTool(id)
            }}
            className={`rounded-md p-1.5 ${tool === id ? 'bg-amber-400 text-ink-950' : 'text-slate-400 hover:bg-ink-800 hover:text-slate-200'}`}
          >
            <Icon size={15} />
          </button>
        ))}

        {tool === 'opening' ? (
          <select
            value={kind}
            onChange={(event) => setKind(event.target.value as OpeningKind)}
            className="ml-1 rounded-md border border-ink-700 bg-ink-900 px-1.5 py-1 text-[11px] text-slate-300"
          >
            {OPENING_KINDS.map((entry) => (
              <option key={entry} value={entry}>{entry}</option>
            ))}
          </select>
        ) : null}

        <div className="ml-auto flex items-center gap-1">
          <span className="px-1 text-[11px] tabular-nums text-slate-500">{zoomLabel}</span>
          <button type="button" title="Fit to plan" onClick={fit} className="rounded-md p-1.5 text-slate-400 hover:bg-ink-800 hover:text-slate-200">
            <Maximize2 size={15} />
          </button>
          <button type="button" title="Undo (Cmd/Ctrl+Z)" disabled={!canUndo} onClick={() => undo()} className="rounded-md p-1.5 text-slate-400 disabled:opacity-30 hover:bg-ink-800 hover:text-slate-200">
            <Undo2 size={15} />
          </button>
          <button type="button" title="Redo (Cmd/Ctrl+Shift+Z)" disabled={!canRedo} onClick={() => redo()} className="rounded-md p-1.5 text-slate-400 disabled:opacity-30 hover:bg-ink-800 hover:text-slate-200">
            <Redo2 size={15} />
          </button>
          <button type="button" title="Close the editor" onClick={close} className="rounded-md p-1.5 text-slate-400 hover:bg-ink-800 hover:text-slate-200">
            <X size={15} />
          </button>
        </div>
      </div>

      <div ref={shell} className="relative min-h-0 flex-1 overflow-hidden">
        <canvas
          ref={canvas}
          className="absolute inset-0 h-full w-full touch-none"
          style={{ cursor: tool === 'select' ? 'default' : 'crosshair' }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerLeave={onPointerUp}
          onDoubleClick={finishWall}
          onWheel={onWheel}
        />
        <p className="pointer-events-none absolute right-3 top-3 text-right text-[11px] leading-relaxed text-slate-500">
          {tool === 'wall' ? 'Click to add points · double-click to finish' : null}
          {tool === 'room' ? 'Drag a rectangle' : null}
          {tool === 'opening' ? 'Click a wall' : null}
          {tool === 'select' ? 'Drag a corner or a wall · Shift-click to add' : null}
          {tool === 'erase' ? 'Click a wall or a doorway' : null}
          <br />
          <span className="text-slate-600">Alt suspends snapping</span>
        </p>
      </div>
    </div>
  )
}
