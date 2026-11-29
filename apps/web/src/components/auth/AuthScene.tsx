import { Component, useEffect, useMemo, useRef } from 'react'
import type { ReactNode } from 'react'
import { Canvas, useFrame } from '@react-three/fiber'
import { Grid } from '@react-three/drei'
import * as THREE from 'three'
import type { Vector3Tuple } from '../../types'
import type { DecorColors, DecorPrimitiveKind } from '../../types/venue'
import { buildWallGeometries, planBounds } from '../../utils/wallGeometry'
import { prefersReducedMotion } from '../../utils/motion'
import { DEMO_PLAN } from './demoPlan'
import { BLUEPRINT, CHANDELIER_LIGHTS, FIRST_CHANDELIER, FLOOR_COLOR, FOG, PLACEMENTS, WALL_COLOR } from './demoVenue'
import { DecorPrimitive } from '../venue/DecorPrimitives'
import { useDecorSlots } from '../venue/useDecorSlots'

// ---------------------------------------------------------------- timing --

/**
 * One timeline, in seconds from mount, that every part reads.
 *
 * Lines first, then walls, then furniture: the order the product itself works
 * in, and the order a viewer can follow. Everything is a function of elapsed
 * time rather than chained callbacks, so a dropped frame costs nothing and the
 * reduced-motion path is simply "evaluate as if finished".
 */
const T = {
  linesIn: 0.5,
  wallsStart: 0.45,
  wallRise: 0.8,
  wallStagger: 0.1,
  furnitureStart: 1.6,
  furnitureStagger: 0.028,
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
 * Breathing room around the plan when the camera frames it. The orbit's worst
 * case is the plan's half-diagonal (11.7 m here); half the longest side times
 * this still clears it, so nothing is cropped at any angle.
 */
const FRAMING_MARGIN = 1.2

// ------------------------------------------------------------ components --

/**
 * The drawing the room is built from, laid on the floor before the walls rise.
 *
 * Every wall segment as a gold hairline, exactly where the wall will stand,
 * which is the floor plan the product starts from. It fades back once the
 * walls are up rather than vanishing: the drawing stays under the building.
 */
function Blueprint(): React.JSX.Element {
  const reduced = useMemo(prefersReducedMotion, [])

  const segments = useMemo(() => {
    const out: { position: Vector3Tuple; rotationY: number; length: number }[] = []
    for (const path of DEMO_PLAN) {
      const count = path.points.length
      const limit = path.closed ? count : count - 1
      for (let index = 0; index < limit; index++) {
        const a = path.points[index]
        const b = path.points[(index + 1) % count]
        if (!a || !b) continue
        const dx = b.x - a.x
        const dy = b.y - a.y
        out.push({
          position: [(a.x + b.x) / 2, 0.012, -(a.y + b.y) / 2],
          // A box along +X maps to world (cos θ, 0, -sin θ); plan y is world -z.
          rotationY: Math.atan2(dy, dx),
          length: Math.hypot(dx, dy),
        })
      }
    }
    return out
  }, [])

  // One material shared by every line, so a single opacity drives them all.
  const material = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: BLUEPRINT,
        transparent: true,
        opacity: 0,
        toneMapped: false,
      }),
    [],
  )
  useEffect(() => () => material.dispose(), [material])

  useFrame(({ clock }) => {
    if (reduced) {
      material.opacity = 0.14
      return
    }
    const t = clock.elapsedTime
    const arrived = easeOut(clamp01(t / T.linesIn))
    const settled = easeOut(clamp01((t - WALLS_DONE + 0.3) / 0.9))
    material.opacity = arrived * (1 - 0.86 * settled)
  })

  return (
    <group>
      {segments.map((segment, index) => (
        <mesh
          key={index}
          position={segment.position}
          rotation={[0, segment.rotationY, 0]}
          material={material}
        >
          <boxGeometry args={[segment.length, 0.008, 0.07]} />
        </mesh>
      ))}
    </group>
  )
}

function Walls(): React.JSX.Element {
  const group = useRef<THREE.Group>(null)
  const reduced = useMemo(prefersReducedMotion, [])

  const walls = useMemo(() => buildWallGeometries(DEMO_PLAN, 0.18), [])
  // Geometries handed in as props are ours to dispose; R3F only disposes what
  // it created from JSX.
  useEffect(() => () => walls.forEach((wall) => wall.geometry.dispose()), [walls])

  // Extrusion is baked so walls occupy y from 0 up, which means scaling y about
  // the origin grows them out of the floor rather than from their middle.
  useFrame(({ clock }) => {
    const parent = group.current
    if (!parent) return
    parent.children.forEach((child, index) => {
      const t = reduced
        ? 1
        : clamp01((clock.elapsedTime - T.wallsStart - index * T.wallStagger) / T.wallRise)
      child.scale.y = Math.max(0.001, easeOut(t))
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

  // Each wrapper carries the piece's position, so scaling the wrapper grows the
  // piece from its own floor point rather than sweeping it in from the origin.
  useFrame(({ clock }) => {
    const parent = group.current
    if (!parent) return
    parent.children.forEach((child, index) => {
      const t = reduced
        ? 1
        : clamp01(
            (clock.elapsedTime - T.furnitureStart - index * T.furnitureStagger) / T.furnitureRise,
          )
      child.scale.setScalar(Math.max(0.001, easeOut(t)))
    })
  })

  return (
    <group ref={group}>
      {PLACEMENTS.map((item, index) => (
        <group key={index} position={item.at}>
          <Piece
            kind={item.kind}
            colors={item.colors}
            rotationY={item.rotationY}
            scale={item.scale}
          />
        </group>
      ))}
    </group>
  )
}

/**
 * Warm light from the chandeliers, brought up as they arrive.
 *
 * Separate from the furniture rather than nested inside it: a light inside a
 * group scaled to nothing would still shine at full strength.
 */
function ChandelierLight(): React.JSX.Element {
  const group = useRef<THREE.Group>(null)
  const reduced = useMemo(prefersReducedMotion, [])
  const start = T.furnitureStart + FIRST_CHANDELIER * T.furnitureStagger

  useFrame(({ clock }) => {
    const parent = group.current
    if (!parent) return
    const intensity = easeOut(reduced ? 1 : clamp01((clock.elapsedTime - start) / 1.2)) * 11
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
 * A slow orbit, framed from the plan's own extents.
 *
 * Driven here rather than with OrbitControls: nothing is interactive, and a
 * controls rig would add input handling and damping to manage for a camera
 * that only ever moves in a circle.
 */
function OrbitingCamera(): null {
  const reduced = useMemo(prefersReducedMotion, [])
  const bounds = useMemo(() => planBounds(DEMO_PLAN), [])

  useFrame(({ camera, clock, scene }) => {
    if (!bounds || !(camera instanceof THREE.PerspectiveCamera)) return

    // Distance is solved from the camera's own frustum rather than guessed at.
    // This panel is tall and narrow, where the horizontal field of view is much
    // tighter than the vertical one, so a fixed multiple of the plan's size
    // frames it on a wide screen and crops it badly here.
    const halfV = THREE.MathUtils.degToRad(camera.fov) / 2
    const halfH = Math.atan(Math.tan(halfV) * camera.aspect)
    const reach = (Math.max(bounds.width, bounds.depth) / 2) * FRAMING_MARGIN
    const distance = Math.max(reach / Math.tan(halfH), reach / Math.tan(halfV))

    // Held still when the viewer has asked for less motion.
    const angle = reduced ? 0.95 : 0.95 + clock.elapsedTime * 0.04
    const height = distance * 0.42
    const ground = Math.sqrt(Math.max(distance * distance - height * height, 1))

    camera.position.set(
      bounds.centerX + Math.sin(angle) * ground,
      height,
      bounds.centerZ + Math.cos(angle) * ground,
    )
    // Aimed below the floor, which lifts the building into the top of the frame
    // and clear of the copy that sits over the bottom of the panel.
    camera.lookAt(bounds.centerX, -3.2, bounds.centerZ)

    // Fog is placed relative to the camera, because the camera's distance is
    // itself solved from the aspect ratio: a fixed near/far that flattered the
    // room on a wide screen sat in front of it on a narrow one and turned the
    // whole building black. It starts just past the far wall, so only the
    // grid dissolves.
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
 * WebGL can be unavailable — a blocked context, a software renderer that gives
 * up, a driver the browser has blacklisted. None of that should stand between
 * someone and the sign-in form, so the panel simply falls back to its gradient.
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

/**
 * The 3D venue behind the sign-in panel.
 *
 * Decorative, so it is hidden from assistive technology and never focusable —
 * the page's content is the form beside it.
 */
export function AuthScene(): React.JSX.Element {
  return (
    <SceneBoundary>
      <div aria-hidden="true" className="absolute inset-0">
        <Canvas
          shadows
          // Capped: this is background texture, not the studio, and a retina
          // panel would otherwise render four times the pixels for no gain.
          dpr={[1, 1.75]}
          camera={{ fov: 40, near: 0.1, far: 200 }}
          gl={{ antialias: true, alpha: true }}
          style={{ background: 'transparent' }}
        >
          <OrbitingCamera />
          {/* Fog in the panel's own colour, so the grid dissolves into the
              page instead of ending at an edge. Near and far are set every
              frame by the camera, from its solved distance. */}
          <fog attach="fog" args={[FOG, 40, 90]} />

          <hemisphereLight args={['#fff1dc', '#2a2018', 0.75]} />
          <directionalLight
            position={[10, 14, 6]}
            intensity={1.9}
            color="#ffeccd"
            castShadow
            shadow-mapSize={[2048, 2048]}
            shadow-bias={-0.0004}
            shadow-camera-left={-17}
            shadow-camera-right={17}
            shadow-camera-top={17}
            shadow-camera-bottom={-17}
          />
          {/* A cool bounce opposite the key, so shadowed walls keep their form. */}
          <directionalLight position={[-8, 5, -6]} intensity={0.45} color="#9fb6d8" />
          <ChandelierLight />

          {/* The floor slab, covering hall and alcove, sitting exactly at y=0. */}
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[-1.3, 0, 0]} receiveShadow>
            <planeGeometry args={[20.8, 11.2]} />
            <meshStandardMaterial color={FLOOR_COLOR} roughness={0.92} />
          </mesh>

          <Blueprint />
          <Walls />
          <Furniture />

          {/* The studio's own grid, a centimetre below the slab so the two
              never z-fight, extending the drawing out past the building.
              `fadeDistance` is measured from the camera, which sits some forty
              units back to frame this panel — anything near the plan's own size
              fades the grid out entirely before it is ever seen. */}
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
