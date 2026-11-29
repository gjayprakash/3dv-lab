import { Component, useEffect, useMemo, useRef } from 'react'
import type { ReactNode } from 'react'
import { Canvas, useFrame } from '@react-three/fiber'
import { Grid } from '@react-three/drei'
import * as THREE from 'three'
import type { Vector3Tuple } from '../../../types'
import type { DecorColors, DecorPrimitiveKind } from '../../../types/venue'
import { DEMO_PLAN } from '../../../components/auth/demoPlan'
import { BLUEPRINT, CHANDELIER_LIGHTS, FIRST_CHANDELIER, FLOOR_COLOR, FOG, PLACEMENTS, WALL_COLOR } from '../../../components/auth/demoVenue'
import { DecorPrimitive } from '../../../components/venue/DecorPrimitives'
import { useDecorSlots } from '../../../components/venue/useDecorSlots'
import { buildWallGeometries, planBounds } from '../../../utils/wallGeometry'
import { prefersReducedMotion } from '../../../utils/motion'

/**
 * The venue the sign-in page shows, built again for the landing page.
 *
 * Same room, same pieces, same painter: `DEMO_PLAN` through the product's own
 * `buildWallGeometries`, dressed with `DecorPrimitive` in the studio's own
 * colour slots. Nothing here is a mesh download or a photograph of a room — it
 * is the thing the studio draws, which is the whole claim the section makes.
 *
 * It differs from the sign-in panel in two ways only, both about the shape of
 * the box it sits in: the camera frames a wide landscape card rather than a
 * tall narrow column, and it looks at the building rather than below it, since
 * there is no form to keep clear of. The build-up — lines, then walls, then
 * furniture — is the same timeline, started when the section comes into view,
 * so a visitor who scrolls to it watches the room built rather than finding it
 * already standing.
 */

/** Breathing room around the plan at every orbit angle. */
const FRAMING_MARGIN = 1.18

/** The build-up, in seconds from the moment the section is first seen. */
const T = {
  linesIn: 0.5,
  wallsStart: 0.45,
  wallRise: 0.8,
  wallStagger: 0.1,
  furnitureStart: 1.5,
  furnitureStagger: 0.026,
  furnitureRise: 0.45,
} as const

const WALLS_DONE = T.wallsStart + DEMO_PLAN.length * T.wallStagger + T.wallRise

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}

/** Ease out cubic, so a thing arrives rather than stops. */
function easeOut(t: number): number {
  return 1 - (1 - t) ** 3
}

/**
 * Seconds since this part of the scene mounted — which is when the section
 * came into view, because that is when the canvas is created.
 *
 * The clock is per-component rather than the renderer's, so the build-up plays
 * from the beginning for a visitor who arrives at the section late, instead of
 * being most of the way through before they have seen it.
 */
function useElapsed(): () => number {
  const began = useRef(performance.now())
  return useMemo(() => () => (performance.now() - began.current) / 1000, [])
}

export function StudioScene({ paused = false }: { readonly paused?: boolean }): React.JSX.Element {
  return (
    <SceneBoundary>
      <div aria-hidden="true" className="absolute inset-0">
        <Canvas
          shadows
          // Paused rather than unmounted when the section scrolls away: a
          // remount would replay the build-up and pay for the context again,
          // and a visitor who scrolls back should find the room standing.
          frameloop={paused ? 'never' : 'always'}
          dpr={[1, 1.75]}
          camera={{ fov: 38, near: 0.1, far: 220 }}
          gl={{ antialias: true, alpha: true }}
          style={{ background: 'transparent' }}
        >
          <OrbitingCamera />
          <fog attach="fog" args={[FOG, 40, 90]} />

          <hemisphereLight args={['#fff1dc', '#2a2018', 0.8]} />
          <directionalLight
            position={[10, 14, 6]}
            intensity={2}
            color="#ffeccd"
            castShadow
            shadow-mapSize={[2048, 2048]}
            shadow-bias={-0.0004}
            shadow-camera-left={-17}
            shadow-camera-right={17}
            shadow-camera-top={17}
            shadow-camera-bottom={-17}
          />
          <directionalLight position={[-8, 5, -6]} intensity={0.48} color="#9fb6d8" />
          <ChandelierLight />

          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[-1.3, 0, 0]} receiveShadow>
            <planeGeometry args={[20.8, 11.2]} />
            <meshStandardMaterial color={FLOOR_COLOR} roughness={0.92} />
          </mesh>

          <Blueprint />
          <Walls />
          <Furniture />

          <Grid
            args={[120, 120]}
            position={[0, -0.01, 0]}
            cellSize={1}
            cellThickness={0.6}
            cellColor="#39424f"
            sectionSize={5}
            sectionThickness={1.1}
            sectionColor="#5a6878"
            fadeDistance={140}
            fadeStrength={1}
            followCamera={false}
            infiniteGrid={false}
          />
        </Canvas>
      </div>
    </SceneBoundary>
  )
}

/**
 * The floor plan, laid on the ground before the walls rise, fading back once
 * they are up: the drawing stays under the building.
 */
function Blueprint(): React.JSX.Element {
  const reduced = useMemo(prefersReducedMotion, [])
  const elapsed = useElapsed()

  const segments = useMemo(() => {
    const out: { position: Vector3Tuple; rotationY: number; length: number }[] = []
    for (const path of DEMO_PLAN) {
      const count = path.points.length
      const limit = path.closed ? count : count - 1
      for (let index = 0; index < limit; index++) {
        const a = path.points[index]
        const b = path.points[(index + 1) % count]
        if (!a || !b) continue
        out.push({
          position: [(a.x + b.x) / 2, 0.012, -(a.y + b.y) / 2],
          // A box along +X maps to world (cos θ, 0, -sin θ); plan y is world -z.
          rotationY: Math.atan2(b.y - a.y, b.x - a.x),
          length: Math.hypot(b.x - a.x, b.y - a.y),
        })
      }
    }
    return out
  }, [])

  const material = useMemo(() => new THREE.MeshBasicMaterial({ color: BLUEPRINT, transparent: true, opacity: 0, toneMapped: false }), [])
  useEffect(() => () => material.dispose(), [material])

  useFrame(() => {
    if (reduced) {
      material.opacity = 0.14
      return
    }
    const t = elapsed()
    material.opacity = easeOut(clamp01(t / T.linesIn)) * (1 - 0.86 * easeOut(clamp01((t - WALLS_DONE + 0.3) / 0.9)))
  })

  return (
    <group>
      {segments.map((segment, index) => (
        <mesh key={index} position={segment.position} rotation={[0, segment.rotationY, 0]} material={material}>
          <boxGeometry args={[segment.length, 0.008, 0.07]} />
        </mesh>
      ))}
    </group>
  )
}

function Walls(): React.JSX.Element {
  const group = useRef<THREE.Group>(null)
  const reduced = useMemo(prefersReducedMotion, [])
  const elapsed = useElapsed()

  const walls = useMemo(() => buildWallGeometries(DEMO_PLAN, 0.18), [])
  useEffect(() => () => walls.forEach((wall) => wall.geometry.dispose()), [walls])

  // Extrusion is baked from y = 0 up, so scaling y grows a wall out of the floor.
  useFrame(() => {
    const parent = group.current
    if (!parent) return
    const t = elapsed()
    parent.children.forEach((child, index) => {
      child.scale.y = Math.max(0.001, easeOut(reduced ? 1 : clamp01((t - T.wallsStart - index * T.wallStagger) / T.wallRise)))
    })
  })

  return (
    <group ref={group}>
      {walls.map((wall) => (
        <mesh key={wall.pathId} geometry={wall.geometry} castShadow receiveShadow>
          <meshStandardMaterial color={WALL_COLOR} roughness={0.88} metalness={0} />
        </mesh>
      ))}
    </group>
  )
}

/** One studio decor piece in studio colours: the same component, the same painter. */
function Piece({
  kind,
  colors,
  rotationY = 0,
  scale = 1,
}: {
  readonly kind: DecorPrimitiveKind
  readonly colors: DecorColors
  readonly rotationY?: number
  readonly scale?: number
}): React.JSX.Element {
  const ref = useRef<THREE.Group>(null)
  useDecorSlots(ref, colors)
  return (
    <group ref={ref} rotation={[0, rotationY, 0]} scale={scale}>
      <DecorPrimitive kind={kind} />
    </group>
  )
}

function Furniture(): React.JSX.Element {
  const group = useRef<THREE.Group>(null)
  const reduced = useMemo(prefersReducedMotion, [])
  const elapsed = useElapsed()

  // Each wrapper carries the piece's position, so scaling the wrapper grows the
  // piece from its own floor point rather than sweeping it in from the origin.
  useFrame(() => {
    const parent = group.current
    if (!parent) return
    const t = elapsed()
    parent.children.forEach((child, index) => {
      child.scale.setScalar(Math.max(0.001, easeOut(reduced ? 1 : clamp01((t - T.furnitureStart - index * T.furnitureStagger) / T.furnitureRise))))
    })
  })

  return (
    <group ref={group}>
      {PLACEMENTS.map((item, index) => (
        <group key={index} position={item.at}>
          <Piece kind={item.kind} colors={item.colors} rotationY={item.rotationY} scale={item.scale} />
        </group>
      ))}
    </group>
  )
}

/** Warm light from the chandeliers, brought up as they arrive. */
function ChandelierLight(): React.JSX.Element {
  const group = useRef<THREE.Group>(null)
  const reduced = useMemo(prefersReducedMotion, [])
  const elapsed = useElapsed()
  const start = T.furnitureStart + FIRST_CHANDELIER * T.furnitureStagger

  useFrame(() => {
    const parent = group.current
    if (!parent) return
    const intensity = easeOut(reduced ? 1 : clamp01((elapsed() - start) / 1.2)) * 11
    parent.children.forEach((child) => {
      if (child instanceof THREE.PointLight) child.intensity = intensity
    })
  })

  return (
    <group ref={group}>
      {CHANDELIER_LIGHTS.map((position, index) => (
        <pointLight key={index} position={position} color="#ffd9a3" distance={9.5} decay={2} />
      ))}
    </group>
  )
}

/**
 * A slow orbit, framed from the plan's own extents for a wide card.
 *
 * Distance is solved from the camera's own frustum rather than guessed, so the
 * room is framed the same whether the card is 900 pixels across or 1400. The
 * look-at point sits a little below the floor, which lifts the building off
 * the bottom edge without tilting the horizon.
 */
function OrbitingCamera(): null {
  const reduced = useMemo(prefersReducedMotion, [])
  const bounds = useMemo(() => planBounds(DEMO_PLAN), [])
  const elapsed = useElapsed()

  useFrame(({ camera, scene }) => {
    if (!bounds || !(camera instanceof THREE.PerspectiveCamera)) return

    const halfV = THREE.MathUtils.degToRad(camera.fov) / 2
    const halfH = Math.atan(Math.tan(halfV) * camera.aspect)
    const reach = (Math.max(bounds.width, bounds.depth) / 2) * FRAMING_MARGIN
    const distance = Math.max(reach / Math.tan(halfH), reach / Math.tan(halfV))

    // Held still when the viewer has asked for less motion; otherwise a slow
    // turn, about two and a half minutes to come all the way round.
    const angle = reduced ? 0.7 : 0.7 + elapsed() * 0.042
    const height = distance * 0.46
    const ground = Math.sqrt(Math.max(distance * distance - height * height, 1))

    camera.position.set(bounds.centerX + Math.sin(angle) * ground, height, bounds.centerZ + Math.cos(angle) * ground)
    camera.lookAt(bounds.centerX, -1.1, bounds.centerZ)

    // Fog sits relative to the solved distance, so only the grid dissolves.
    if (scene.fog instanceof THREE.Fog) {
      scene.fog.near = distance + reach * 0.9
      scene.fog.far = distance + reach * 3.4
    }
  })

  return null
}

/**
 * Renders the children, or nothing at all if they throw.
 *
 * WebGL can be unavailable — a blocked context, a driver the browser has
 * blacklisted — and none of that should cost the landing page its section.
 * The still underneath shows through instead.
 */
class SceneBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  public constructor(props: { children: ReactNode }) {
    super(props)
    this.state = { failed: false }
  }

  public static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }

  public override render(): ReactNode {
    return this.state.failed ? null : this.props.children
  }
}
