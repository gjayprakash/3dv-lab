import { useRef, useState } from 'react'
import * as THREE from 'three'
import { Html } from '@react-three/drei'
import type { ThreeEvent } from '@react-three/fiber'
import { useStore } from '../../store/useStore'
import { useStudioUiStore } from '../../store/useStudioUiStore'
import { useVenueStore } from '../../store/useVenueStore'
import { useDecorCatalogStore } from '../../store/useDecorCatalogStore'
import type { Point2D, WallPath } from '../../types'
import { clampHeight, midpointOf, movePoint, rayToGround, translatePoints, worldOf } from '../../utils/plan/drag3d'
import { snap } from '../../utils/plan/snap'
import { gridSpacing } from '../../utils/plan/viewport'
import { revalidate } from '../../utils/plan/revalidate'

/**
 * Handles on the selected wall, in the room.
 *
 * Fine adjustment belongs where the consequence is visible: whether a doorway
 * is in the right place is a question you answer by standing in front of it,
 * not by looking down at a line. Drawing stays in 2D, where it is precise.
 *
 * Every drag is constrained to the plan. A wall lifted off the floor is never
 * what anyone meant, so the only way to change y is the height handle, and the
 * only way to change x and z is the ground plane. The arithmetic is the same
 * plan-space arithmetic the 2D canvas uses, snapping included — one editor,
 * two viewpoints.
 */

const HANDLE = '#f0b429'
const HANDLE_HOT = '#3ddc97'
/** Radius of an endpoint handle, in metres. Big enough to grab, small enough not to hide the corner. */
const GRAB = 0.16
/** Pixels of tolerance for the shared snapping resolver, converted per drag. */
const SNAP_SCALE = 60

type Grab =
  | { readonly kind: 'point'; readonly pathId: string; readonly index: number; readonly origin: readonly Point2D[] }
  | { readonly kind: 'body'; readonly pathId: string; readonly from: Point2D; readonly origin: readonly Point2D[] }
  | { readonly kind: 'height'; readonly pathId: string; readonly startY: number; readonly startHeight: number }

export function WallGizmos(): React.JSX.Element | null {
  const open = useStudioUiStore((state) => state.planEditorOpen)
  const selected = useStudioUiStore((state) => state.selectedWalls)
  const wallPaths = useStore((state) => state.wallPaths)
  const grab = useRef<Grab | null>(null)
  const before = useRef<readonly WallPath[]>([])
  const [readout, setReadout] = useState<string | null>(null)

  // Hooks are all above this line; everything below is plain computation.
  const chosen = open ? wallPaths.filter((path) => selected.has(path.id)) : []

  const resolve = (at: Point2D, exclude: string): Point2D =>
    snap(at, {
      paths: wallPaths,
      scale: SNAP_SCALE,
      grid: gridSpacing(SNAP_SCALE),
      exclude: new Set([exclude]),
    }).point

  const start = (event: ThreeEvent<PointerEvent>, next: Grab): void => {
    event.stopPropagation()
    ;(event.target as Element | null)?.setPointerCapture?.(event.pointerId)
    grab.current = next
    before.current = useStore.getState().wallPaths
  }

  const move = (event: ThreeEvent<PointerEvent>): void => {
    const active = grab.current
    if (!active) return
    event.stopPropagation()
    const store = useStore.getState()
    const path = store.wallPaths.find((entry) => entry.id === active.pathId)
    if (!path) return

    if (active.kind === 'height') {
      // A vertical plane facing the camera through the wall's middle: dragging
      // up and down on it is the only motion a height handle has.
      const mid = midpointOf(path)
      const plane = new THREE.Plane(
        new THREE.Vector3(event.ray.direction.x, 0, event.ray.direction.z).normalize(),
        0,
      ).translate(new THREE.Vector3(...worldOf(mid)))
      const hit = event.ray.intersectPlane(plane, new THREE.Vector3())
      if (!hit) return
      const height = clampHeight(active.startHeight + (hit.y - active.startY))
      store.setWallHeight(active.pathId, height)
      setReadout(`${height.toFixed(2)} m`)
      return
    }

    const at = rayToGround([event.ray.origin.x, event.ray.origin.y, event.ray.origin.z], [
      event.ray.direction.x, event.ray.direction.y, event.ray.direction.z,
    ])
    if (!at) return

    if (active.kind === 'point') {
      const to = resolve(at, active.pathId)
      store.updateWallPoints(active.pathId, movePoint(active.origin, active.index, to))
      const other = active.origin[active.index === 0 ? active.origin.length - 1 : 0]
      if (other) setReadout(`${Math.hypot(to.x - other.x, to.y - other.y).toFixed(2)} m`)
      return
    }

    const to = resolve(at, active.pathId)
    store.updateWallPoints(active.pathId, translatePoints(active.origin, to.x - active.from.x, to.y - active.from.y))
    setReadout(null)
  }

  const end = (): void => {
    if (!grab.current) return
    grab.current = null
    setReadout(null)
    useStore.getState().commitEdit()
    const after = useStore.getState().wallPaths
    if (after === before.current) return
    const result = revalidate({
      before: before.current,
      after,
      decor: useVenueStore.getState().decor,
      catalogue: useDecorCatalogStore.getState().items.map((item) => ({
        ...item,
        slots: item.slots.map((slot) => slot.id),
        emitsLight: item.emitsLight === true,
      })),
    })
    if (result.conflicts.length > 0 || result.roomsBefore !== result.roomsAfter) {
      // eslint-disable-next-line no-console -- the conflict UI is prompt D
      console.info('[plan] revalidation', result)
    }
  }

  if (chosen.length === 0) return null

  return (
    <group name="wall-gizmos" onPointerMove={move} onPointerUp={end} onPointerLeave={end}>
      {chosen.map((path) => {
        const mid = midpointOf(path)
        return (
          <group key={path.id}>
            {path.points.map((point, index) => (
              <mesh
                key={index}
                position={worldOf(point, 0.05)}
                onPointerDown={(event) =>
                  start(event, { kind: 'point', pathId: path.id, index, origin: path.points.map((p) => ({ ...p })) })
                }
              >
                <sphereGeometry args={[GRAB, 16, 12]} />
                <meshBasicMaterial color={HANDLE} depthTest={false} transparent opacity={0.95} />
              </mesh>
            ))}

            <mesh
              position={worldOf(mid, 0.05)}
              onPointerDown={(event) =>
                start(event, { kind: 'body', pathId: path.id, from: mid, origin: path.points.map((p) => ({ ...p })) })
              }
            >
              <boxGeometry args={[GRAB * 1.8, GRAB * 0.6, GRAB * 1.8]} />
              <meshBasicMaterial color={HANDLE} depthTest={false} transparent opacity={0.85} />
            </mesh>

            <mesh
              position={worldOf(mid, path.height + GRAB)}
              onPointerDown={(event) =>
                start(event, {
                  kind: 'height',
                  pathId: path.id,
                  startY: path.height,
                  startHeight: path.height,
                })
              }
            >
              <coneGeometry args={[GRAB, GRAB * 2, 12]} />
              <meshBasicMaterial color={HANDLE_HOT} depthTest={false} transparent opacity={0.95} />
            </mesh>

            {readout ? (
              <Html position={worldOf(mid, path.height / 2)} center distanceFactor={12}>
                <span className="rounded bg-ink-950/85 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-amber-300">
                  {readout}
                </span>
              </Html>
            ) : null}
          </group>
        )
      })}
    </group>
  )
}
