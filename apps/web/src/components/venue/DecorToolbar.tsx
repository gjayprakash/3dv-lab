import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { Html } from '@react-three/drei'
import { useThree } from '@react-three/fiber'
import {
  ChevronDown, ChevronUp, Copy, Eye, EyeOff, Lock, LockOpen, MoreHorizontal,
  Move3d, Palette, RotateCw, Scaling, Trash2,
} from 'lucide-react'
import type { GizmoMode } from '../../store/useVenueStore'
import { useVenueStore } from '../../store/useVenueStore'
import { useDecorCatalogStore } from '../../store/useDecorCatalogStore'
import { useIsMobile } from '../../hooks/useBreakpoint'
import { fromDegrees, toDegrees } from '../../utils/decorTransform'
import { anchorFor } from '../../utils/toolbarAnchor'
import type { AnchorSide } from '../../utils/toolbarAnchor'
import { localBoxOf, projectBox } from '../../utils/screenBox'
import type { DecorSlotId } from '../../types/venue'

/**
 * The controls, on the thing being controlled.
 *
 * Everything here already exists in the sidebar and calls the same store
 * actions — this is a second surface on the same model, not a second
 * implementation. The argument for it is only that editing a chair while
 * looking at a panel three hundred pixels away is editing by correspondence.
 *
 * Rendered with drei's `<Html>` inside the Canvas so it tracks the object, but
 * with no `distanceFactor`: it is a fixed size on screen, because a control
 * that becomes a postage stamp when the camera pulls back is not a control.
 *
 * Where it goes is decided in screen space, every frame — see
 * `calculatePosition` below and `utils/toolbarAnchor.ts`.
 */

const MODES: readonly { mode: GizmoMode; Icon: typeof Move3d; title: string }[] = [
  { mode: 'translate', Icon: Move3d, title: 'Move  (G)' },
  { mode: 'rotate', Icon: RotateCw, title: 'Rotate  (R)' },
  { mode: 'scale', Icon: Scaling, title: 'Scale  (S)' },
]

/**
 * Until the card has been measured, which is a frame or two.
 *
 * Deliberately a little larger than the card really is (246 x 40 collapsed):
 * guessing big pushes the first frame further from the object, and the failure
 * this whole file exists to prevent is the card landing on top of it.
 */
const ASSUMED_CARD = { width: 264, height: 48 }

export function DecorToolbar(): React.JSX.Element | null {
  const selectedId = useVenueStore((state) => state.selectedDecorId)
  const item = useVenueStore((state) => state.decor.find((entry) => entry.id === state.selectedDecorId) ?? null)
  const dragging = useVenueStore((state) => state.draggingDecor)
  const gizmoMode = useVenueStore((state) => state.gizmoMode)
  const definition = useDecorCatalogStore((state) => (item ? state.byId.get(item.decorId) : undefined))
  const scene = useThree((state) => state.scene)
  const isMobile = useIsMobile()

  const [editing, setEditing] = useState<'x' | 'z' | 'rot' | 'scale' | null>(null)
  const [draft, setDraft] = useState('')
  const [swatches, setSwatches] = useState(false)
  const [overflow, setOverflow] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const leader = useRef<HTMLDivElement>(null)

  /**
   * The object's box, in the object's own space, measured once per piece.
   *
   * Walking the mesh tree is the expensive half of knowing where something is
   * on screen, and it only changes when the model or the scale does. Moving
   * and turning are carried by the matrix the projection already reads.
   */
  const localBox = useRef<THREE.Box3 | null>(null)
  const target = useRef<THREE.Object3D | null>(null)
  useEffect(() => {
    if (!selectedId) {
      target.current = null
      localBox.current = null
      return
    }
    const object = scene.getObjectByName(`decor:${selectedId}`) ?? null
    target.current = object
    localBox.current = object ? localBoxOf(object) : null
  }, [scene, selectedId, item?.decorId, item?.scale, item?.visible])

  /**
   * Measured rather than assumed, and measured from a callback ref rather than
   * an effect.
   *
   * `<Html>` renders its children into a portal it creates in its own effect,
   * so on the pass where this component's effects run the card is not in the
   * document yet and a `useRef` still reads null. It stayed null, the anchor
   * kept using the guess above, and a card 56 px wider than the guess sat 28 px
   * further left than it was told to — over the object, which is the one thing
   * this is all for. A callback ref fires when the node actually arrives.
   */
  const cardSize = useRef({ ...ASSUMED_CARD })
  const watching = useRef<ResizeObserver | null>(null)
  const shell = (node: HTMLDivElement | null): void => {
    watching.current?.disconnect()
    watching.current = null
    if (!node) return
    const measure = (): void => {
      if (node.offsetWidth > 0) cardSize.current = { width: node.offsetWidth, height: node.offsetHeight }
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    watching.current = observer
  }
  useEffect(() => () => watching.current?.disconnect(), [])

  /** The side last chosen. Feeding it back is the whole of the hysteresis. */
  const side = useRef<AnchorSide | null>(null)
  /** Null until the first successful projection, so nothing starts in a corner. */
  const lastAt = useRef<[number, number] | null>(null)

  /**
   * Where the card goes, in pixels, recomputed by drei on every frame.
   *
   * drei calls this from its own `useFrame` and only touches the DOM when the
   * answer has actually moved, so orbiting repositions the card and standing
   * still costs a projection and nothing else. Eight corners through a matrix
   * is the entire per-frame budget; the `Box3` behind them was measured once.
   */
  const calculatePosition = (
    _group: THREE.Object3D,
    camera: THREE.Camera,
    size: { width: number; height: number },
  ): [number, number] => {
    const middle: [number, number] = [size.width / 2, size.height / 2]
    const object = target.current
    const box = localBox.current
    if (!object || !box) return lastAt.current ?? middle
    const rect = projectBox(box, object.matrixWorld, camera, size)
    // Entirely behind the lens: leave the card where it was rather than throw
    // it across the viewport for one frame. drei has already hidden it.
    if (!rect) return lastAt.current ?? middle

    const anchor = anchorFor(rect, cardSize.current, size, side.current)
    side.current = anchor.side
    lastAt.current = [anchor.x, anchor.y]

    // The leader is only drawn when the card had to be pinned to an edge,
    // which is when it is no longer obviously attached to anything.
    const line = leader.current
    if (line) {
      if (anchor.leader) {
        const dx = (rect.minX + rect.maxX) / 2 - anchor.x
        const dy = (rect.minY + rect.maxY) / 2 - anchor.y
        line.style.display = 'block'
        line.style.width = `${Math.hypot(dx, dy)}px`
        line.style.transform = `rotate(${Math.atan2(dy, dx)}rad)`
      } else {
        line.style.display = 'none'
      }
    }
    return lastAt.current
  }

  const slots = useMemo(() => definition?.slots ?? [], [definition])

  if (!item || !selectedId) return null

  const store = useVenueStore.getState()
  const pinned = item.locked === true
  const degrees = toDegrees(item.rotationY)

  const startEditing = (field: typeof editing, value: number): void => {
    if (pinned) return
    setEditing(field)
    setDraft(String(value))
  }

  const applyEdit = (): void => {
    const value = Number.parseFloat(draft)
    if (Number.isFinite(value)) {
      if (editing === 'x') store.updateDecor(item.id, { position: [value, item.position[1], item.position[2]] })
      if (editing === 'z') store.updateDecor(item.id, { position: [item.position[0], item.position[1], value] })
      if (editing === 'rot') store.updateDecor(item.id, { rotationY: fromDegrees(value) })
      if (editing === 'scale') store.updateDecor(item.id, { scale: value })
      store.commitDecorEdit()
    }
    setEditing(null)
  }

  const field = (
    key: 'x' | 'z' | 'rot' | 'scale',
    label: string,
    value: number,
    suffix: string,
  ): React.JSX.Element =>
    editing === key ? (
      <input
        autoFocus
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={applyEdit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') applyEdit()
          if (event.key === 'Escape') setEditing(null)
          event.stopPropagation()
        }}
        className="w-14 rounded bg-ink-800 px-1 text-[11px] tabular-nums text-amber-200 outline-none"
      />
    ) : (
      <button
        type="button"
        onClick={() => startEditing(key, value)}
        title={`${label} — click to type an exact figure`}
        className="rounded px-1 text-[11px] tabular-nums text-slate-400 hover:bg-ink-800 hover:text-slate-100 disabled:opacity-50"
        disabled={pinned}
      >
        <span className="text-slate-600">{label}</span> {value.toFixed(key === 'scale' ? 2 : 1)}{suffix}
      </button>
    )

  const button = (
    onClick: () => void,
    Icon: typeof Move3d,
    title: string,
    active = false,
  ): React.JSX.Element => (
    <button
      // The title is unique within the card and stable across renders, which
      // is what a key is for; the mode buttons are a list and had none.
      key={title}
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={active}
      onClick={onClick}
      className={`rounded-md p-1.5 ${active ? 'bg-amber-400 text-ink-950' : 'text-slate-400 hover:bg-ink-800 hover:text-slate-100'}`}
    >
      <Icon size={isMobile ? 18 : 14} />
    </button>
  )

  /** The readout, which is also the only thing shown while a drag is in flight. */
  const readout = (
    <div className="flex items-center gap-0.5">
      {field('x', 'x', item.position[0], 'm')}
      {field('z', 'z', item.position[2], 'm')}
      {field('rot', '∠', degrees, '°')}
      {field('scale', '×', item.scale, '')}
      {pinned ? <Lock size={11} className="ml-0.5 text-amber-400" aria-label="Locked" /> : null}
    </div>
  )

  return (
    <Html
      position={item.position}
      center
      calculatePosition={calculatePosition}
      zIndexRange={[40, 0]}
      style={{ pointerEvents: dragging ? 'none' : 'auto' }}
    >
      <div className="relative">
        {/* Only ever visible when the card has been pinned to a viewport edge
            because the object filled the view; shown then so the card is not
            floating unattached in a corner. */}
        <div
          ref={leader}
          style={{ display: 'none' }}
          className="pointer-events-none absolute left-1/2 top-1/2 h-px origin-left bg-amber-400/50"
        />
        <div
          ref={shell}
          // Nothing here may reach `OrbitControls` or the scene's raycaster:
          // pressing a button must not orbit the camera or deselect the item.
          onPointerDown={(event) => event.stopPropagation()}
          onPointerUp={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
          onWheel={(event) => event.stopPropagation()}
          // An overlay rather than a wall: see-through until the hand arrives.
          className="flex w-max select-none flex-col gap-1 rounded-lg border border-ink-700 bg-ink-950/90 p-1 opacity-85 shadow-lg backdrop-blur transition-opacity hover:opacity-100"
        >
          {/*
            While the piece is under the hand the buttons are useless and the
            numbers are the whole point, so the card becomes the readout and
            nothing else. It is the one time exact figures are worth the space
            without being asked for.
          */}
          {dragging ? readout : (
            <div className="flex items-center gap-0.5">
              {MODES.map(({ mode, Icon, title }) =>
                button(() => store.setGizmoMode(mode), Icon, title, gizmoMode === mode && !pinned),
              )}
              <span className="mx-0.5 h-4 w-px bg-ink-700" />
              {/* Duplicate and delete earn their place in the row; the rest
                  are one click deeper, which is where things you do once per
                  piece belong. */}
              {button(() => store.duplicateDecor(item.id), Copy, 'Duplicate  (⌘D)')}
              {button(() => store.removeDecor(item.id), Trash2, 'Delete')}
              {button(() => { setOverflow((was) => !was); setSwatches(false) }, MoreHorizontal, 'More', overflow)}
              <span className="mx-0.5 h-4 w-px bg-ink-700" />
              {button(
                () => setExpanded((was) => !was),
                expanded ? ChevronUp : ChevronDown,
                expanded ? 'Hide the figures' : 'Type exact figures',
                expanded,
              )}
              {pinned ? <Lock size={11} className="ml-0.5 text-amber-400" aria-label="Locked" /> : null}
            </div>
          )}

          {overflow && !dragging ? (
            <div className="flex items-center gap-0.5 border-t border-ink-800 pt-1">
              {button(() => store.toggleDecorVisibility(item.id), item.visible ? Eye : EyeOff, item.visible ? 'Hide' : 'Show')}
              {button(
                () => {
                  store.updateDecor(item.id, { locked: !pinned })
                  store.commitDecorEdit()
                },
                pinned ? Lock : LockOpen,
                pinned ? 'Unlock' : 'Lock in place',
                pinned,
              )}
              {slots.length > 0 ? button(() => setSwatches((was) => !was), Palette, 'Colours', swatches) : null}
            </div>
          ) : null}

          {/* Editing an exact figure is a deliberate act, so it is asked for
              rather than offered on every selection. */}
          {expanded && !dragging ? (
            <div className="border-t border-ink-800 pt-1">{readout}</div>
          ) : null}

          {swatches && overflow && !dragging && slots.length > 0 ? (
            <div className="flex items-center gap-1.5 border-t border-ink-800 pt-1">
              {slots.map((slot) => (
                <label key={slot.id} title={slot.label} className="flex cursor-pointer items-center">
                  <input
                    type="color"
                    value={item.colors[slot.id as DecorSlotId] ?? slot.defaultColor}
                    onChange={(event) => store.setDecorColor(item.id, slot.id, event.target.value)}
                    onBlur={() => store.commitDecorEdit()}
                    className="h-5 w-5 cursor-pointer rounded-full border border-ink-700 bg-transparent p-0"
                  />
                </label>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </Html>
  )
}
