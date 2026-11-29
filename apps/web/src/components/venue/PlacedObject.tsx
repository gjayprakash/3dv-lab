import { Component, Suspense, memo, useEffect, useMemo, useRef } from 'react'
import type { ErrorInfo, ReactNode } from 'react'
import * as THREE from 'three'
import { useGLTF } from '@react-three/drei'
import { useThree } from '@react-three/fiber'
import { RigidBody } from '@react-three/rapier'
import type { RapierRigidBody } from '@react-three/rapier'
import { dragPlaneY, isDrag, isPinned } from '../../utils/decorDrag'
import type { PlacementFault } from '../../utils/decorate/validate'
import { gatherSnapTargets, pixelsPerMetre, snapDecor } from '../../utils/decorSnap'
import { wallsOf } from '../../utils/spawn'
import type { SnapContext } from '../../utils/decorSnap'
import { useStore } from '../../store/useStore'
import { rayToGround } from '../../utils/plan/drag3d'
import { clone as cloneSkeleton } from 'three/examples/jsm/utils/SkeletonUtils.js'
import type { ThreeEvent } from '@react-three/fiber'
import type { DecorColors, DecorSlotId, PlacedDecor } from '../../types/venue'
import { useDecorCatalogStore } from '../../store/useDecorCatalogStore'
import { useVenueStore } from '../../store/useVenueStore'
import { DecorStandIn } from './DecorPrimitives'
import { useDecorSlots } from './useDecorSlots'

interface PainterProps {
  readonly colors: DecorColors
  readonly nodeSlots?: Readonly<Record<string, DecorSlotId>>
  /** Slot for the model's untextured meshes when nothing names them. */
  readonly fallback?: DecorSlotId
  readonly children: ReactNode
}

/**
 * Owns recolouring for whatever content it wraps.
 *
 * It sits *inside* Suspense deliberately. Above the boundary its effect would
 * run against the fallback and never re-run when the real model arrived; one
 * painter per content branch means each branch paints itself as it commits.
 */
function SlotPainter({ colors, nodeSlots, fallback, children }: PainterProps): React.JSX.Element {
  const ref = useRef<THREE.Group>(null)
  useDecorSlots(ref, colors, nodeSlots, fallback)
  return <group ref={ref}>{children}</group>
}

function GltfDecor({ url }: { readonly url: string }): React.JSX.Element {
  const { scene } = useGLTF(url)
  // Clone per instance: the cached graph is shared by every placement.
  const model = useMemo(() => {
    const copy = cloneSkeleton(scene)
    copy.traverse((child: THREE.Object3D) => {
      if ((child as THREE.Mesh).isMesh) {
        child.castShadow = true
        child.receiveShadow = true
      }
    })
    return copy
  }, [scene])
  return <primitive object={model} />
}

interface BoundaryProps {
  readonly children: ReactNode
  readonly fallback: ReactNode
  readonly resetKey: string
}

/**
 * A missing or malformed `.glb` makes `useGLTF` throw, and an unhandled throw
 * inside the Canvas tears down the whole scene. Each item gets its own boundary
 * so a bad model degrades to its parametric stand-in instead.
 */
class DecorErrorBoundary extends Component<BoundaryProps, { failed: boolean }> {
  public constructor(props: BoundaryProps) {
    super(props)
    this.state = { failed: false }
  }

  public static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }

  public override componentDidUpdate(previous: BoundaryProps): void {
    if (previous.resetKey !== this.props.resetKey && this.state.failed) {
      this.setState({ failed: false })
    }
  }

  public override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.warn('Falling back to parametric decor:', error.message, info.componentStack)
  }

  public override render(): ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}

/**
 * One placed decor item: transform from the store, geometry from the catalogue
 * (GLTF when defined, parametric otherwise), colours from its slot map, and an
 * optional point light for pieces that are meant to glow.
 */
/**
 * One placed piece.
 *
 * Memoised, and that is not an optimisation so much as the difference between
 * a studio that responds and one that does not. Moving a single item replaces
 * the `decor` array, which re-renders the list, which without this re-renders
 * every piece in the venue — three hundred of them to move one chair. The
 * props are an item object that only changes for the piece that moved, and a
 * boolean, so the comparison is exact rather than a heuristic.
 */
export const PlacedObject = memo(function PlacedObject({
  item,
  /** False for a fixture the scene has capped out of carrying a real light. */
  lit = true,
  /** Set when the piece is standing in a wall, in another piece, or off-plan. */
  fault = null,
}: {
  readonly item: PlacedDecor
  readonly lit?: boolean
  readonly fault?: PlacementFault | null
}): React.JSX.Element | null {
  const selectDecor = useVenueStore((state) => state.selectDecor)
  const selected = useVenueStore((state) => state.selectedDecorId === item.id)
  // `OrbitControls` is `makeDefault`, so r3f hands it over here and the drag
  // can switch it off for its duration rather than the camera fighting it.
  const controls = useThree((state) => state.controls) as { enabled?: boolean } | null
  const camera = useThree((state) => state.camera) as { fov?: number; position: { x: number; y: number; z: number } }
  const size = useThree((state) => state.size)
  const setGuides = useVenueStore((state) => state.setSnapGuides)
  const setOrbiting = (enabled: boolean): void => {
    if (controls) controls.enabled = enabled
  }
  const commitDecorEdit = useVenueStore((state) => state.commitDecorEdit)
  const moveDecor = useVenueStore((state) => state.updateDecor)
  const definition = useDecorCatalogStore((state) => state.byId.get(item.decorId))
  const resolve = useDecorCatalogStore((state) => state.resolve)

  // A piece the list does not carry — archived since the scene was saved —
  // is fetched by id once; until then, and if it is truly gone, nothing draws.
  useEffect(() => {
    if (!definition) void resolve(item.decorId)
  }, [definition, item.decorId, resolve])

  const body = useRef<RapierRigidBody | null>(null)
  const drag = useRef<{
    from: { x: number; y: number }
    moved: boolean
    planeY: number
    grabbed: { x: number; y: number } | null
    half: { w: number; d: number }
    context: SnapContext
  } | null>(null)
  const [x, y, z] = item.position

  /**
   * Pushes a committed move or turn onto the physics body.
   *
   * Rapier does not watch the object it was built from: `@react-three/rapier`
   * only re-reads the transform when one of its *mutable* options changes, and
   * `position` is not one of them — `setRigidBodyOptions` would do exactly this
   * if it ever ran. So the prop moves the mesh and this moves the body.
   *
   * Colliders are defined in the body's own space, so they come along. Nothing
   * is rebuilt, which is the whole point: this used to remount the body and
   * regenerate a cuboid per child mesh on every nudge.
   */
  useEffect(() => {
    const rigid = body.current
    if (!rigid) return
    rigid.setTranslation({ x, y, z }, false)
    // Yaw about Y as a quaternion, which is what Rapier speaks.
    const half = item.rotationY / 2
    rigid.setRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) }, false)
  }, [x, y, z, item.rotationY])

  if (!definition) return null

  const primitive = (
    <SlotPainter colors={item.colors}>
      <DecorStandIn definition={definition} />
    </SlotPainter>
  )

  const handleClick = (event: ThreeEvent<MouseEvent>): void => {
    event.stopPropagation()
    selectDecor(item.id)
  }

  /**
   * Dragging the object itself, rather than a gizmo arrow.
   *
   * The arrows are a few pixels wide at a working camera distance, and the
   * thing everyone tries first is to grab the object. It slides on a
   * horizontal plane at its own level, so a chandelier does not dive to the
   * floor when pulled sideways.
   *
   * Only the already-selected item moves: a press on anything else selects it
   * and stops there, or every click would risk nudging the room.
   */
  const onPointerDown = (event: ThreeEvent<PointerEvent>): void => {
    if (!selected || isPinned(item)) return
    event.stopPropagation()
    ;(event.target as Element | null)?.setPointerCapture?.(event.pointerId)
    /*
      The camera stands down here, on the press, and not when the drag is
      recognised a few pixels later.

      `OrbitControls` listens on the same canvas this press arrived through, so
      stopping propagation in r3f does nothing to it — r3f dispatches its own
      synthetic events from a single native listener, and the orbit listener is
      a second one on the same element. It had already begun a rotation by the
      time the dead zone was crossed, and a hand delivers that distance as a
      dozen one-pixel moves, every one of them swinging the view. Dragging a
      chair a few centimetres threw the camera across the room.
    */
    setOrbiting(false)
    // Gathered once, here, and not again for the rest of the drag. Rebuilding
    // "what could this line up with" on every pointer event would be O(the
    // whole room) per frame for an answer that barely changes.
    const store = useVenueStore.getState()
    const catalogue = useDecorCatalogStore.getState()
    const footprint = definition?.footprint ?? [0.5, 0.5]
    drag.current = {
      from: { x: event.nativeEvent.clientX, y: event.nativeEvent.clientY },
      moved: false,
      planeY: dragPlaneY(item, definition),
      grabbed: null,
      half: { w: ((footprint[0] ?? 0.5) * item.scale) / 2, d: ((footprint[1] ?? 0.5) * item.scale) / 2 },
      context: {
        walls: wallsOf(useStore.getState().wallPaths),
        neighbours: gatherSnapTargets(
          store.decor,
          item.id,
          (decorId) => catalogue.byId.get(decorId),
          { x: item.position[0], y: -item.position[2] },
        ),
        // Pixels per metre at this camera distance, so the tolerance is a
        // screen distance rather than a world one.
        scale: pixelsPerMetre(camera, size.height, item.position),
      },
    }
  }

  const onPointerMove = (event: ThreeEvent<PointerEvent>): void => {
    const active = drag.current
    if (!active) return
    if (!active.moved) {
      // A press is not a drag until it has travelled far enough that the hand
      // meant it.
      if (!isDrag(active.from.x, active.from.y, event.nativeEvent.clientX, event.nativeEvent.clientY)) return
      active.moved = true
      // The toolbar gets out of the way; the camera already has, on the press.
      useVenueStore.getState().setDraggingDecor(true)
    }
    event.stopPropagation()
    const at = rayToGround(
      [event.ray.origin.x, event.ray.origin.y, event.ray.origin.z],
      [event.ray.direction.x, event.ray.direction.y, event.ray.direction.z],
      active.planeY,
    )
    if (!at) return
    // Where on the object it was grabbed, so it does not jump to the cursor.
    if (!active.grabbed) active.grabbed = { x: at.x - item.position[0], y: at.y + item.position[2] }
    const wanted = { x: at.x - active.grabbed.x, y: at.y - active.grabbed.y }
    const snapped = snapDecor(wanted, active.context, {
      half: active.half,
      ...(definition?.mount ? { mount: definition.mount } : {}),
      // Alt suspends snapping, read off the pointer event itself rather than
      // tracked with a key listener — three hundred pieces would mean three
      // hundred listeners for a flag the event already carries.
      enabled: !event.nativeEvent.altKey,
    })
    setGuides(snapped.guides)
    // One write, not two: a wall lends the piece its angle as well as its
    // place, and sending those separately would render the scene twice per
    // pointer move and leave a frame where the sconce faces the wrong way.
    moveDecor(item.id, {
      position: [snapped.x, active.planeY, -snapped.y],
      ...(snapped.rotationY !== undefined && definition?.mount === 'wall'
        ? { rotationY: snapped.rotationY }
        : {}),
    })
  }

  const onPointerUp = (): void => {
    const active = drag.current
    drag.current = null
    if (!active) return
    setOrbiting(true)
    setGuides([])
    if (!active.moved) return
    useVenueStore.getState().setDraggingDecor(false)
    commitDecorEdit()
  }

  /**
   * What forces a new body, and what does not.
   *
   * Moving and turning no longer do: the effect above carries those to the
   * body directly. Scale still does, because a Rapier collider does not follow
   * a parent's scale — the half-extents were measured from the child geometry
   * when the body mounted, and the only way to remeasure them is to mount
   * again. Scaling is rare and dragging is constant, so that is the right
   * place to pay.
   */
  const bodyKey = `${item.decorId}|${item.scale}`

  const content = (
    <group
      visible={item.visible}
      onClick={handleClick}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerLeave={onPointerUp}
      // The camera is switched off for the length of a press, so every way a
      // press can end has to switch it back on. A capture lost to an
      // alt-tab or a cancelled gesture never produces a pointerup, and
      // without these the view would simply stop orbiting for good.
      onPointerCancel={onPointerUp}
      onLostPointerCapture={onPointerUp}
    >
      {definition.modelUrl ? (
        <DecorErrorBoundary resetKey={definition.modelUrl} fallback={primitive}>
          <Suspense fallback={primitive}>
            {/* The item's own first slot dresses whatever the model does not
                name — for a garland that is its blooms, for a chair its cloth. */}
            <SlotPainter
              colors={item.colors}
              nodeSlots={definition.nodeSlots}
              fallback={definition.slots[0]?.id}
            >
              {/* An upload's native units become the declared size here; the
                  user's own scale on the item stays on the outer group. */}
              <group scale={definition.baseScale}>
                <GltfDecor url={definition.modelUrl} />
              </group>
            </SlotPainter>
          </Suspense>
        </DecorErrorBoundary>
      ) : (
        primitive
      )}

      {/*
        Lights live with the item that emits them, so moving a chandelier moves
        its pool of light. Intensity 0 removes the light entirely rather than
        leaving a zero-strength one in the renderer's list.
      */}
      {/*
        A piece somewhere it should not be is marked, not moved. The outline is
        the footprint that was actually tested, drawn in the item's own frame so
        it turns and scales with the piece for free — a marker that disagreed
        with the rectangle the check used would be worse than none.
      */}
      {fault ? (
        <lineSegments position={[0, 0.03, 0]} renderOrder={3}>
          <edgesGeometry
            args={[new THREE.BoxGeometry(definition.footprint[0], 0.001, definition.footprint[1])]}
          />
          <lineBasicMaterial color="#ff6b5c" depthTest={false} toneMapped={false} />
        </lineSegments>
      ) : null}

      {definition.emitsLight && lit && item.lightIntensity > 0 && item.visible ? (
        <pointLight
          position={[0, definition.mount === 'ceiling' ? -0.6 : 0.5, 0]}
          intensity={item.lightIntensity * 12}
          distance={14}
          decay={2}
          color={item.colors.accentColor}
          castShadow={false}
        />
      ) : null}
    </group>
  )

  // The transform lives on whatever the outermost object is, so the gizmo
  // finds one thing to move whether or not the piece has a body.
  const placed = {
    name: `decor:${item.id}`,
    userData: { decorId: item.id },
    position: item.position,
    rotation: [0, item.rotationY, 0] as [number, number, number],
    scale: item.scale,
  }

  // Hidden items are out of the room entirely, colliders included.
  if (!item.visible) return <group {...placed}>{content}</group>

  return (
    // Per *child mesh*, not one hull for the whole item: the catalogue pieces
    // are built from separate boxes, so a table keeps the open space underneath
    // that the 0.4 m crawl stance exists to exploit.
    //
    // The transform is on the body rather than on a group inside it, so the
    // object the gizmo drags and the object Rapier measured are the same one.
    <RigidBody ref={body} key={bodyKey} type="fixed" colliders="cuboid" {...placed}>
      {content}
    </RigidBody>
  )
})
