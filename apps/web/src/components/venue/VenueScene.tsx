import { Suspense, useDeferredValue, useEffect, useMemo, useRef } from 'react'
import type { RefObject } from 'react'
import * as THREE from 'three'
import { Canvas, useThree } from '@react-three/fiber'
import { AdaptiveDpr, AdaptiveEvents, OrbitControls } from '@react-three/drei'
import { Physics } from '@react-three/rapier'
import type { Vector3Tuple } from '../../types'
import { useIsTouch } from '../../hooks/useBreakpoint'
import { useStore } from '../../store/useStore'
import { useVenueStore } from '../../store/useVenueStore'
import { useDecorCatalogStore } from '../../store/useDecorCatalogStore'
import type { DecorDefinition, PlacedDecor as PlacedDecorItem } from '../../types/venue'
import { planBounds } from '../../utils/wallGeometry'
import { placementFaults } from '../../utils/decorate/validate'
import { catalogueEntries } from '../../utils/decorate/brief'
import { wallsOf } from '../../utils/spawn'
import type { PlanBounds } from '../../utils/wallGeometry'
import { buildTour } from '../../utils/cinematicTour'
import { VenueShell } from './VenueShell'
import { GroundPlane } from './GroundPlane'
import { TourStageBridge } from './TourStageBridge'
import { CinematicCamera } from './CinematicCamera'
import { PlacedObject } from './PlacedObject'
import { PlayerController } from './PlayerController'
import { findSpawn } from '../../utils/spawn'
import { LightingSetup } from './LightingSetup'
import { TransformGizmos } from './TransformGizmos'
import { DecorToolbar } from './DecorToolbar'
import { SnapGuides } from './SnapGuides'
import { WallGizmos } from './WallGizmos'
import { SurfaceProjectorBridge } from './SurfaceProjector'
import type { SurfaceProjector } from './SurfaceProjector'

/** Marker that tracks the cursor while a decor card is dragged over the room. */
function DropPreview({ position }: { readonly position: Vector3Tuple }): React.JSX.Element {
  return (
    <group position={position}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]}>
        <ringGeometry args={[0.5, 0.68, 40]} />
        <meshBasicMaterial color="#e0b64a" transparent opacity={0.9} depthWrite={false} />
      </mesh>
      <mesh position={[0, 0.6, 0]}>
        <cylinderGeometry args={[0.02, 0.02, 1.2, 8]} />
        <meshBasicMaterial color="#e0b64a" transparent opacity={0.45} depthWrite={false} />
      </mesh>
    </group>
  )
}

interface OrbitLike {
  readonly target: THREE.Vector3
  update: () => void
}

/** The vantage point, as multiples of the plan's longest side, that framed every plan until now. */
const OFFSET = [0.72, 0.62, 0.92] as const
/** Nothing should touch the edges of the frame. */
const MARGIN = 1.12

/**
 * The vantage point a landscape window gets, and has always got.
 *
 * Also the camera's starting value, before the canvas has been measured and
 * anything better can be worked out.
 */
function framingFor(bounds: PlanBounds | null): { position: Vector3Tuple; target: Vector3Tuple } {
  if (!bounds) {
    return { position: [14, 12, 18], target: [0, 1.5, 0] }
  }
  const reach = Math.max(bounds.width, bounds.depth)
  return {
    position: [
      bounds.centerX + reach * OFFSET[0],
      reach * OFFSET[1],
      bounds.centerZ + reach * OFFSET[2],
    ],
    target: [bounds.centerX, bounds.height * 0.4, bounds.centerZ],
  }
}

/**
 * Which corner to stand at when the window is taller than it is wide.
 *
 * A field of view is stated vertically, so a portrait window's *horizontal*
 * field is the narrow one — on a phone held upright, less than half of fifty
 * degrees. A hall is usually much longer than it is deep, and viewed across
 * its length it either runs off both edges or has to be backed away from
 * until it is a band in the middle of the screen. Standing at the short end
 * instead sends the long axis away from the viewer, where the screen has room
 * for it, and the room fills the frame the way it does on a desktop.
 */
function approachFor(bounds: PlanBounds, portrait: boolean): THREE.Vector3 {
  const alongX = portrait && bounds.width >= bounds.depth
  return new THREE.Vector3(
    alongX ? OFFSET[2] : OFFSET[0],
    OFFSET[1],
    alongX ? OFFSET[0] : OFFSET[2],
  ).normalize()
}

/**
 * How far along `direction` the whole plan sits inside the frame.
 *
 * Measured rather than derived: the projected size of a box seen from a
 * corner depends on its diagonal, the viewing angle and the aspect together,
 * and every closed form for it is an approximation that is wrong for some
 * plan. Projecting the eight corners and reading the overshoot is exact for
 * whatever the camera actually is. Two passes, because for a centred subject
 * the projected size is very nearly inversely proportional to distance, so
 * the first correction lands within a percent and the second removes the rest.
 */
function distanceToFit(
  camera: THREE.PerspectiveCamera,
  bounds: PlanBounds,
  direction: THREE.Vector3,
  target: THREE.Vector3,
  start: number,
): number {
  const corners: THREE.Vector3[] = []
  for (const x of [bounds.minX, bounds.maxX]) {
    for (const y of [0, bounds.height]) {
      for (const z of [bounds.minZ, bounds.maxZ]) corners.push(new THREE.Vector3(x, y, z))
    }
  }

  let distance = start
  const probe = new THREE.Vector3()
  for (let pass = 0; pass < 2; pass += 1) {
    camera.position.copy(target).addScaledVector(direction, distance)
    camera.lookAt(target)
    camera.updateMatrixWorld()
    camera.updateProjectionMatrix()
    let extent = 0
    for (const corner of corners) {
      probe.copy(corner).project(camera)
      extent = Math.max(extent, Math.abs(probe.x), Math.abs(probe.y))
    }
    if (!(extent > 0)) break
    distance *= extent * MARGIN
  }
  return distance
}

/**
 * Re-aims the camera when a new plan changes the framing.
 *
 * Done imperatively rather than by keying the `<Canvas>`: that would tear down
 * the WebGL context and rebuild every geometry just to move the camera.
 *
 * What it re-fits for is deliberately narrow: a new plan, an explicit reset,
 * and the two things that make an existing fit simply wrong — the canvas
 * being measured for the first time, since until then its size is a
 * placeholder whose shape is nothing like the window's, and the orbit
 * controls appearing, which happens a beat after this component and otherwise
 * leaves the look-at point at the world origin. Turning a phone counts as a
 * new shape too. Ordinary resizing does not re-fit, so nobody's orbiting is
 * yanked back by a scrollbar.
 */
function CameraFraming({
  bounds,
  enabled,
  resetSignal,
}: {
  readonly bounds: PlanBounds | null
  readonly enabled: boolean
  readonly resetSignal: number
}): null {
  const camera = useThree((state) => state.camera)
  const controls = useThree((state) => state.controls) as OrbitLike | null
  const size = useThree((state) => state.size)
  const measured = size.width > 0 && size.height > 0
  const portrait = measured && size.width < size.height

  const signature = [
    bounds ? Object.values(bounds).join(',') : 'none',
    resetSignal,
    portrait ? 'portrait' : 'landscape',
    controls ? 'controls' : 'none',
  ].join('|')
  const applied = useRef<string | null>(null)

  useEffect(() => {
    // While walking the player owns the camera; reframing would fight it.
    if (!enabled || !measured || applied.current === signature) return
    applied.current = signature

    const { position, target } = framingFor(bounds)
    if (bounds && portrait) {
      const aim = new THREE.Vector3(target[0], target[1], target[2])
      const direction = approachFor(bounds, true)
      const reach = Math.max(bounds.width, bounds.depth)
      const distance = distanceToFit(
        camera as THREE.PerspectiveCamera,
        bounds,
        direction,
        aim,
        Math.hypot(OFFSET[0], OFFSET[1], OFFSET[2]) * reach,
      )
      camera.position.copy(aim).addScaledVector(direction, distance)
    } else {
      camera.position.set(position[0], position[1], position[2])
    }

    if (controls) {
      controls.target.set(target[0], target[1], target[2])
      controls.update()
    } else {
      camera.lookAt(target[0], target[1], target[2])
    }
  }, [signature, enabled, measured, portrait, camera, controls, bounds])

  return null
}

/**
 * How many decor pieces may carry a real light.
 *
 * Every point light is evaluated per fragment by every lit material in the
 * scene, and three.js rebuilds every one of those shaders whenever the count
 * changes. A dressed twelve-room venue asked for forty-four: the frame rate
 * fell away and each change to what was on screen stalled while shaders
 * recompiled, which is the catch you feel when you move the camera. Eight is
 * what a forward renderer carries without complaint.
 *
 * The fixtures that miss out still render — a chandelier is still a
 * chandelier — they simply do not cast their own pool of light. The
 * environment map lights the room either way.
 */
const MAX_DECOR_LIGHTS = 8

/**
 * Which pieces carry a real light: the important ones, spread out.
 *
 * Ceiling fixtures lead because a chandelier lights a room where a candelabra
 * lights a table, then the strongest, then by id so the set never depends on
 * the order the pieces happen to be in. After the first, each pick is the one
 * furthest from everything picked so far — otherwise all eight land in the
 * hall and a twelve-room venue has eleven dark rooms.
 */
export function litDecor(
  decor: readonly PlacedDecorItem[],
  byId: ReadonlyMap<string, DecorDefinition>,
): ReadonlySet<string> {
  const candidates = decor.filter((item) => {
    const definition = byId.get(item.decorId)
    return definition?.emitsLight === true && item.lightIntensity > 0 && item.visible
  })
  if (candidates.length <= MAX_DECOR_LIGHTS) return new Set(candidates.map((item) => item.id))

  const ranked = [...candidates].sort((a, b) => {
    const rank = (item: PlacedDecorItem): number => (byId.get(item.decorId)?.mount === 'ceiling' ? 0 : 1)
    return rank(a) - rank(b) || b.lightIntensity - a.lightIntensity || a.id.localeCompare(b.id)
  })

  const chosen: PlacedDecorItem[] = [ranked[0] as PlacedDecorItem]
  const taken = new Set<string>([chosen[0]!.id])
  while (chosen.length < MAX_DECOR_LIGHTS) {
    let best: PlacedDecorItem | null = null
    let furthest = -1
    for (const item of ranked) {
      if (taken.has(item.id)) continue
      let nearest = Infinity
      for (const other of chosen) {
        const dx = item.position[0] - other.position[0]
        const dz = item.position[2] - other.position[2]
        nearest = Math.min(nearest, dx * dx + dz * dz)
      }
      if (nearest > furthest) {
        furthest = nearest
        best = item
      }
    }
    if (!best) break
    chosen.push(best)
    taken.add(best.id)
  }
  return new Set(chosen.map((item) => item.id))
}

function PlacedDecor(): React.JSX.Element {
  const decor = useVenueStore((state) => state.decor)
  const byId = useDecorCatalogStore((state) => state.byId)
  const lit = useMemo(() => litDecor(decor, byId), [decor, byId])

  // The same verdict `expandPlan` runs its own output through, so a piece the
  // user drags into a wall is wrong by exactly the rule that would have stopped
  // the placer putting it there. Asking a different question here — an eroded
  // floor mask, say — marks every uplighter the placer *meant* to stand against
  // a wall.
  const wallPaths = useStore((state) => state.wallPaths)
  const walls = useMemo(() => wallsOf(wallPaths), [wallPaths])
  const entries = useMemo(() => catalogueEntries([...byId.values()]), [byId])
  // Deferred: the polygon scan is about 1 ms at 150 pieces and the warning it
  // feeds is advisory, so it rides behind the drag rather than inside it. The
  // marker lands a frame after the piece crosses the wall, which nobody can
  // see, and the drag itself costs nothing.
  const settled = useDeferredValue(decor)
  const faults = useMemo(() => placementFaults(settled, walls, entries), [settled, walls, entries])

  return (
    <>
      {decor.map((item) => (
        <PlacedObject
          key={item.id}
          item={item}
          lit={lit.has(item.id)}
          fault={faults.get(item.id) ?? null}
        />
      ))}
    </>
  )
}

export interface VenueSceneProps {
  readonly projectorRef: RefObject<SurfaceProjector | null>
  readonly dropPreview: Vector3Tuple | null
  /** Bumped when the studio asks for the view to be re-fitted to the plan. */
  readonly resetSignal: number
}

/**
 * The single 3D view.
 *
 * Orbit and walk are two cameras onto one scene, not two scenes: the same
 * extruded plan, the same decor, the same materials. Walking is how you check
 * the room at eye level after arranging it from above.
 */
export function VenueScene({ projectorRef, dropPreview, resetSignal }: VenueSceneProps): React.JSX.Element {
  const wallPaths = useStore((state) => state.wallPaths)
  const viewMode = useStore((state) => state.viewMode)
  const selectDecor = useVenueStore((state) => state.selectDecor)
  const selectSurface = useVenueStore((state) => state.selectSurface)
  // Input, not layout: what the renderer costs depends on the pointer and the
  // GPU behind it, not on how wide the window happens to be.
  const isTouch = useIsTouch()

  const bounds = useMemo(() => planBounds(wallPaths), [wallPaths])
  const walking = viewMode === 'fps'
  const touring = viewMode === 'cinematic'
  const shots = useMemo(
    () => (touring ? buildTour(wallPaths, bounds) : []),
    [touring, wallPaths, bounds],
  )

  const { fogNear, fogFar } = useMemo(() => {
    const reach = bounds ? Math.max(bounds.width, bounds.depth) : 30
    return { fogNear: Math.max(60, reach * 2.5), fogFar: Math.max(180, reach * 7) }
  }, [bounds])

  /*
    The camera's starting point, before the canvas exists and can be measured.
    `CameraFraming` re-fits it on the first frame with the real aspect, so this
    only has to be somewhere sensible rather than exactly right.
  */
  const framing = useMemo(() => framingFor(bounds), [bounds])

  // The walk starts at the most open point of the plan, facing its longest
  // clear line — not at the bounding-box centre, which on a real hall is as
  // likely to be inside a partition as in a room.
  const spawn = useMemo(() => findSpawn(wallPaths, bounds), [wallPaths, bounds])

  return (
    <Canvas
      shadows
      camera={{ position: framing.position, fov: 50, near: 0.05, far: 1000 }}
      onPointerMissed={() => {
        selectDecor(null)
        selectSurface(null)
      }}
      /*
        A phone's screen is as dense as a laptop's but has a fraction of the
        fill rate, and a venue is a lot of lit surface. Capping the buffer at
        1.5x and dropping MSAA costs a little crispness and roughly halves the
        pixels shaded; the geometry, lighting and colours are identical.
      */
      dpr={[1, isTouch ? 1.5 : 2]}
      /*
        ACES rather than the default linear clamp. An environment-lit room has
        highlights well past 1 — a lamp, a gold rim, the sky through a
        doorway — and linear tone mapping clips them to flat white, taking the
        ivory cloth beside them with it. ACES rolls them off instead, so a
        cream overlay against a cream wall still reads as two colours, which
        is the whole job of this canvas. Exposure a shade over 1 keeps the
        room as bright as it was before the curve was applied.
      */
      gl={{
        antialias: !isTouch,
        powerPreference: 'high-performance',
        toneMapping: THREE.ACESFilmicToneMapping,
        toneMappingExposure: 1.15,
      }}
    >
      {/*
        Both only act while something asks the renderer to regress, which on
        this canvas is orbiting with a finger (below). A mouse never triggers
        them, so a desktop renders exactly as it did.
      */}
      <AdaptiveDpr pixelated />
      <AdaptiveEvents />
      <color attach="background" args={['#1b1f24']} />
      {/* Fog is pushed out past the plan so it only ever softens the ground's
          far edge into a horizon, never the venue itself. */}
      <fog attach="fog" args={['#1b1f24', fogNear, fogFar]} />

      <TourStageBridge />
      <LightingSetup />
      <CameraFraming bounds={bounds} enabled={!walking && !touring} resetSignal={resetSignal} />
      {touring ? <CinematicCamera shots={shots} /> : null}
      <SurfaceProjectorBridge handle={projectorRef} ceilingHeight={bounds?.height ?? 2.8} />

      {/* Stepped only while walking — nothing in the scene moves in orbit, so
          simulating it would burn CPU for no visible difference. */}
      <GroundPlane bounds={bounds} />

      <Physics paused={!walking} gravity={[0, -9.81, 0]}>
        <Suspense fallback={null}>
          <VenueShell />
          <PlacedDecor />
          {walking ? <PlayerController spawn={spawn.position} yaw={spawn.yaw} /> : null}
        </Suspense>
      </Physics>

      <DecorToolbar />
      <WallGizmos />
      <SnapGuides />

      {dropPreview ? <DropPreview position={dropPreview} /> : null}

      {/* Editing is an orbit-mode activity: the pointer is locked while walking,
          and the camera is on rails during the tour. */}
      {walking || touring ? null : <TransformGizmos />}

      {walking || touring ? null : (
        <OrbitControls
          makeDefault
          enableDamping
          dampingFactor={0.08}
          // Drops resolution for the duration of a drag and restores it on
          // release: a phone keeps the frame rate where it matters, when the
          // view is moving and detail cannot be read anyway.
          regress={isTouch}
          maxPolarAngle={Math.PI / 2 - 0.02}
          minDistance={1}
          maxDistance={400}
        />
      )}
    </Canvas>
  )
}
