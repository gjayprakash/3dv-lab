import { useMemo } from 'react'
import type { ReactNode } from 'react'
import type { Vector3Tuple } from '../../types'
import type { DecorDefinition, DecorPrimitiveKind, DecorSlotId } from '../../types/venue'

/**
 * Parametric stand-ins for the mood-board library.
 *
 * Every mesh carries `userData.slot`. That tag is the entire contract with the
 * theming system: `useDecorSlots` recolours by slot and never needs to know
 * which item it is looking at, exactly as it recolours a GLTF by node name.
 *
 * Dimensions are real-world metres with the origin at the item's floor contact
 * point (or its hanging point, for ceiling items), so nothing needs per-asset
 * offset fudging when it is dropped into the venue.
 */

interface PartProps {
  readonly slot: DecorSlotId
  readonly children: ReactNode
  readonly position?: Vector3Tuple
  readonly rotation?: Vector3Tuple
  readonly roughness?: number
  readonly metalness?: number
  /** > 0 marks the material emissive; the slot painter then tints the glow. */
  readonly emissiveIntensity?: number
  /** < 1 makes the part see-through: a beam of light, not a cone of plastic. */
  readonly opacity?: number
}

function Part({
  slot,
  children,
  position,
  rotation,
  roughness = 0.8,
  metalness = 0.05,
  emissiveIntensity = 0,
  opacity = 1,
}: PartProps): React.JSX.Element {
  const glowing = emissiveIntensity > 0
  const translucent = opacity < 1
  return (
    <mesh
      userData={{ slot }}
      position={position}
      rotation={rotation}
      castShadow={!glowing && !translucent}
      receiveShadow={!glowing}
    >
      {children}
      <meshStandardMaterial
        roughness={roughness}
        metalness={metalness}
        emissiveIntensity={emissiveIntensity}
        toneMapped={!glowing}
        transparent={translucent}
        opacity={opacity}
        // A translucent beam must not occlude what is behind it in the depth
        // buffer, or the wall it washes would vanish through it.
        depthWrite={!translucent}
      />
    </mesh>
  )
}

/**
 * Deterministic jitter. Blooms must not rearrange themselves on every render,
 * so offsets come from the index rather than `Math.random`.
 */
function jitter(index: number, salt: number): number {
  const value = Math.sin(index * 127.1 + salt * 311.7) * 43758.5453
  return value - Math.floor(value) - 0.5
}

/** Scattered blooms with a little foliage mixed through. */
function Blooms({
  count,
  radius,
  place,
  salt = 0,
}: {
  readonly count: number
  readonly radius: number
  readonly place: (index: number) => Vector3Tuple
  readonly salt?: number
}): React.JSX.Element {
  const items = useMemo(
    () =>
      Array.from({ length: count }, (_, index) => ({
        index,
        position: place(index),
        size: radius * (0.7 + 0.55 * Math.abs(jitter(index, salt + 3))),
        // Every third element is foliage, which keeps arrangements from
        // reading as a solid ball of one colour.
        slot: (index % 3 === 2 ? 'fabricColor' : 'accentColor') as DecorSlotId,
      })),
    [count, radius, place, salt],
  )
  return (
    <>
      {items.map((item) => (
        <Part key={item.index} slot={item.slot} position={item.position} roughness={0.95}>
          <icosahedronGeometry args={[item.size, 1]} />
        </Part>
      ))}
    </>
  )
}

// --------------------------------------------------------------- seating ----

function LoungeSofa(): React.JSX.Element {
  return (
    <group>
      <Part slot="fabricColor" position={[0, 0.3, 0]} roughness={0.95}>
        <boxGeometry args={[2.0, 0.26, 0.85]} />
      </Part>
      <Part slot="fabricColor" position={[0, 0.58, -0.33]} roughness={0.95}>
        <boxGeometry args={[2.0, 0.56, 0.2]} />
      </Part>
      {[0.92, -0.92].map((x) => (
        <Part key={x} slot="fabricColor" position={[x, 0.52, 0]} roughness={0.95}>
          <boxGeometry args={[0.16, 0.32, 0.85]} />
        </Part>
      ))}
      {[-0.52, 0.52].map((x) => (
        <Part key={x} slot="accentColor" position={[x, 0.53, -0.14]} rotation={[0.35, 0, 0]} roughness={0.95}>
          <boxGeometry args={[0.34, 0.34, 0.12]} />
        </Part>
      ))}
      {[
        [0.88, 0.085, 0.36],
        [-0.88, 0.085, 0.36],
        [0.88, 0.085, -0.36],
        [-0.88, 0.085, -0.36],
      ].map((position, index) => (
        <Part key={index} slot="frameColor" position={position as Vector3Tuple} roughness={0.5}>
          <cylinderGeometry args={[0.035, 0.03, 0.17, 8]} />
        </Part>
      ))}
    </group>
  )
}

function Armchair(): React.JSX.Element {
  return (
    <group>
      <Part slot="fabricColor" position={[0, 0.4, 0]} roughness={0.95}>
        <boxGeometry args={[0.72, 0.22, 0.7]} />
      </Part>
      <Part slot="fabricColor" position={[0, 0.66, -0.28]} roughness={0.95}>
        <boxGeometry args={[0.72, 0.6, 0.14]} />
      </Part>
      {[0.36, -0.36].map((x) => (
        <Part key={x} slot="fabricColor" position={[x, 0.56, 0]} roughness={0.95}>
          <boxGeometry args={[0.13, 0.26, 0.7]} />
        </Part>
      ))}
      <Part slot="accentColor" position={[0, 0.52, 0.34]} roughness={0.9}>
        <boxGeometry args={[0.7, 0.03, 0.03]} />
      </Part>
      {[
        [0.3, 0.145, 0.28],
        [-0.3, 0.145, 0.28],
        [0.3, 0.145, -0.28],
        [-0.3, 0.145, -0.28],
      ].map((position, index) => (
        <Part key={index} slot="frameColor" position={position as Vector3Tuple} roughness={0.5}>
          <cylinderGeometry args={[0.03, 0.025, 0.29, 8]} />
        </Part>
      ))}
    </group>
  )
}

// ---------------------------------------------------------------- tables ----

function DiningTable(): React.JSX.Element {
  const place = useMemo(
    () =>
      (index: number): Vector3Tuple => {
        const angle = (index / 7) * Math.PI * 2
        const r = 0.13 + 0.04 * jitter(index, 1)
        return [Math.cos(angle) * r, 0.94 + 0.05 * jitter(index, 2), Math.sin(angle) * r]
      },
    [],
  )
  return (
    <group>
      <Part slot="fabricColor" position={[0, 0.38, 0]} roughness={0.95}>
        <boxGeometry args={[1.62, 0.76, 0.92]} />
      </Part>
      <Part slot="fabricColor" position={[0, 0.775, 0]} roughness={0.95}>
        <boxGeometry args={[1.7, 0.03, 1.0]} />
      </Part>
      <Part slot="accentColor" position={[0, 0.795, 0]} roughness={0.9}>
        <boxGeometry args={[1.55, 0.012, 0.34]} />
      </Part>
      <Part slot="frameColor" position={[0, 0.85, 0]} roughness={0.5} metalness={0.4}>
        <cylinderGeometry args={[0.07, 0.1, 0.1, 12]} />
      </Part>
      <Blooms count={7} radius={0.07} place={place} salt={1} />
    </group>
  )
}

function CocktailTable(): React.JSX.Element {
  const place = useMemo(
    () =>
      (index: number): Vector3Tuple => {
        const angle = (index / 5) * Math.PI * 2
        return [Math.cos(angle) * 0.08, 1.16 + 0.04 * jitter(index, 4), Math.sin(angle) * 0.08]
      },
    [],
  )
  return (
    <group>
      <Part slot="frameColor" position={[0, 0.02, 0]} metalness={0.5} roughness={0.4}>
        <cylinderGeometry args={[0.28, 0.32, 0.04, 24]} />
      </Part>
      <Part slot="frameColor" position={[0, 0.55, 0]} metalness={0.5} roughness={0.4}>
        <cylinderGeometry args={[0.05, 0.05, 1.02, 16]} />
      </Part>
      {/* Open-ended cone: a floor-length linen that flares at the hem. */}
      <Part slot="fabricColor" position={[0, 0.63, 0]} roughness={0.95}>
        <cylinderGeometry args={[0.38, 0.42, 0.86, 28, 1, true]} />
      </Part>
      <Part slot="fabricColor" position={[0, 1.07, 0]} roughness={0.95}>
        <cylinderGeometry args={[0.39, 0.39, 0.03, 28]} />
      </Part>
      <Blooms count={5} radius={0.055} place={place} salt={2} />
    </group>
  )
}

// --------------------------------------------------------------- florals ----

function FloralArch(): React.JSX.Element {
  const place = useMemo(
    () =>
      (index: number): Vector3Tuple => {
        // Dressed asymmetrically along the upper-left sweep, as florists do.
        const t = 0.1 + (index / 21) * 0.66
        const angle = Math.PI * t
        const r = 1.25 + 0.08 * jitter(index, 5)
        return [Math.cos(angle) * r, 0.5 + Math.sin(angle) * r, 0.07 * jitter(index, 6)]
      },
    [],
  )
  return (
    <group>
      <Part slot="frameColor" position={[0, 0.5, 0]} metalness={0.55} roughness={0.35}>
        <torusGeometry args={[1.25, 0.05, 12, 48, Math.PI]} />
      </Part>
      {[1.25, -1.25].map((x) => (
        <Part key={x} slot="frameColor" position={[x, 0.25, 0]} metalness={0.55} roughness={0.35}>
          <cylinderGeometry args={[0.05, 0.05, 0.5, 12]} />
        </Part>
      ))}
      {[1.25, -1.25].map((x) => (
        <Part key={`foot${x}`} slot="frameColor" position={[x, 0.02, 0]} metalness={0.55} roughness={0.35}>
          <cylinderGeometry args={[0.17, 0.19, 0.04, 16]} />
        </Part>
      ))}
      <Blooms count={21} radius={0.13} place={place} salt={3} />
    </group>
  )
}

function FlowerWall(): React.JSX.Element {
  const blooms = useMemo(() => {
    const columns = 13
    const rows = 9
    return Array.from({ length: columns * rows }, (_, index) => {
      const col = index % columns
      const row = Math.floor(index / columns)
      return {
        index,
        position: [
          -1.12 + (col / (columns - 1)) * 2.24 + 0.05 * jitter(index, 11),
          0.28 + (row / (rows - 1)) * 1.95 + 0.05 * jitter(index, 12),
          0.1 + 0.035 * jitter(index, 13),
        ] as Vector3Tuple,
        size: 0.095 + 0.04 * Math.abs(jitter(index, 14)),
        slot: (index % 3 === 2 ? 'fabricColor' : 'accentColor') as DecorSlotId,
      }
    })
  }, [])

  return (
    <group>
      <Part slot="frameColor" position={[0, 1.25, 0]} roughness={0.9}>
        <boxGeometry args={[2.4, 2.3, 0.12]} />
      </Part>
      {blooms.map((bloom) => (
        <Part key={bloom.index} slot={bloom.slot} position={bloom.position} roughness={0.95}>
          <icosahedronGeometry args={[bloom.size, 1]} />
        </Part>
      ))}
    </group>
  )
}

function PedestalArrangement(): React.JSX.Element {
  const place = useMemo(
    () =>
      (index: number): Vector3Tuple => {
        const angle = (index / 13) * Math.PI * 2
        const tier = Math.floor(index / 5)
        const r = 0.26 - tier * 0.06 + 0.04 * jitter(index, 15)
        return [Math.cos(angle) * r, 1.2 + tier * 0.11 + 0.05 * jitter(index, 16), Math.sin(angle) * r]
      },
    [],
  )
  return (
    <group>
      <Part slot="frameColor" position={[0, 0.03, 0]} roughness={0.5}>
        <cylinderGeometry args={[0.22, 0.24, 0.06, 20]} />
      </Part>
      <Part slot="frameColor" position={[0, 0.56, 0]} roughness={0.5}>
        <cylinderGeometry args={[0.1, 0.14, 1.0, 20]} />
      </Part>
      <Part slot="frameColor" position={[0, 1.09, 0]} roughness={0.5}>
        <cylinderGeometry args={[0.2, 0.13, 0.08, 20]} />
      </Part>
      <Blooms count={13} radius={0.095} place={place} salt={4} />
    </group>
  )
}

// --------------------------------------------------------------- drapery ----

function DrapePanel(): React.JSX.Element {
  // Alternating panel depths give the flat geometry a pleated read.
  // A wave across the width rather than alternating depths: cloth hangs in a
  // run of folds that deepen and shallow, and two depths in strict rotation
  // reads as corrugation. Each fold is turned a little off square as well, so
  // the light down the run breaks rather than banding.
  const pleats = useMemo(
    () =>
      Array.from({ length: 15 }, (_, index) => {
        const along = index / 14
        return {
          index,
          x: -1.05 + along * 2.1,
          depth: 0.035 + (Math.sin(along * Math.PI * 4.5) * 0.5 + 0.5) * 0.09,
          turn: Math.sin(along * Math.PI * 4.5 + 1) * 0.16,
        }
      }),
    [],
  )
  return (
    <group>
      {/* Rod laid horizontally: the rotation belongs to the mesh, not the geometry. */}
      <Part
        slot="frameColor"
        position={[0, 3.1, 0]}
        rotation={[0, 0, Math.PI / 2]}
        metalness={0.6}
        roughness={0.35}
      >
        <cylinderGeometry args={[0.035, 0.035, 2.3, 12]} />
      </Part>
      {pleats.map((pleat) => (
        <Part
          key={pleat.index}
          slot="fabricColor"
          position={[pleat.x, 1.55, 0]}
          rotation={[0, pleat.turn, 0]}
          roughness={0.98}
        >
          <boxGeometry args={[0.18, 3.05, pleat.depth]} />
        </Part>
      ))}
      <Part slot="accentColor" position={[0, 1.15, 0.07]} roughness={0.85}>
        <boxGeometry args={[2.06, 0.1, 0.06]} />
      </Part>
    </group>
  )
}

function CeilingDrape(): React.JSX.Element {
  // Swags radiating from a central anchor; y is negative because a ceiling
  // item hangs below its mount point.
  const swags = useMemo(
    () =>
      Array.from({ length: 8 }, (_, index) => {
        const angle = (index / 8) * Math.PI * 2
        return { index, angle, radius: 2.9 }
      }),
    [],
  )
  return (
    <group>
      <Part slot="frameColor" position={[0, -0.1, 0]} metalness={0.5} roughness={0.4}>
        <cylinderGeometry args={[0.16, 0.2, 0.2, 16]} />
      </Part>
      {swags.map((swag) => (
        <Part
          key={swag.index}
          slot="fabricColor"
          position={[
            (Math.cos(swag.angle) * swag.radius) / 2,
            -0.55,
            (Math.sin(swag.angle) * swag.radius) / 2,
          ]}
          rotation={[0, -swag.angle, -0.32]}
          roughness={0.98}
        >
          <boxGeometry args={[swag.radius, 0.5, 0.05]} />
        </Part>
      ))}
      {swags.map((swag) => (
        <Part
          key={`light-${swag.index}`}
          slot="accentColor"
          position={[Math.cos(swag.angle) * 1.5, -0.95, Math.sin(swag.angle) * 1.5]}
          emissiveIntensity={2}
          roughness={0.3}
        >
          <sphereGeometry args={[0.05, 10, 10]} />
        </Part>
      ))}
    </group>
  )
}

// -------------------------------------------------------------- lighting ----

function Chandelier(): React.JSX.Element {
  const bulbs = useMemo(
    () =>
      Array.from({ length: 12 }, (_, index) => {
        const angle = (index / 12) * Math.PI * 2
        const outer = index % 2 === 0
        return {
          index,
          position: [
            Math.cos(angle) * (outer ? 0.44 : 0.27),
            outer ? -0.72 : -0.5,
            Math.sin(angle) * (outer ? 0.44 : 0.27),
          ] as Vector3Tuple,
        }
      }),
    [],
  )
  return (
    <group>
      <Part slot="frameColor" position={[0, -0.12, 0]} metalness={0.7} roughness={0.3}>
        <cylinderGeometry args={[0.015, 0.015, 0.25, 8]} />
      </Part>
      {[
        { y: -0.38, r: 0.47 },
        { y: -0.62, r: 0.31 },
      ].map((ring) => (
        <Part
          key={ring.y}
          slot="frameColor"
          position={[0, ring.y, 0]}
          rotation={[Math.PI / 2, 0, 0]}
          metalness={0.7}
          roughness={0.3}
        >
          <torusGeometry args={[ring.r, 0.018, 8, 32]} />
        </Part>
      ))}
      {bulbs.map((bulb) => (
        <Part key={bulb.index} slot="accentColor" position={bulb.position} emissiveIntensity={2.4} roughness={0.3}>
          <sphereGeometry args={[0.055, 12, 12]} />
        </Part>
      ))}
      {bulbs
        .filter((bulb) => bulb.index % 2 === 0)
        .map((bulb) => (
          <Part
            key={`crystal-${bulb.index}`}
            slot="fabricColor"
            position={[bulb.position[0], bulb.position[1] - 0.16, bulb.position[2]]}
            roughness={0.1}
            metalness={0.2}
          >
            <octahedronGeometry args={[0.05, 0]} />
          </Part>
        ))}
    </group>
  )
}

function Uplight(): React.JSX.Element {
  return (
    <group>
      <Part slot="frameColor" position={[0, 0.09, 0]} metalness={0.7} roughness={0.35}>
        <boxGeometry args={[0.22, 0.18, 0.22]} />
      </Part>
      <Part slot="fabricColor" position={[0, 0.19, 0]} emissiveIntensity={1.2} roughness={0.3}>
        <cylinderGeometry args={[0.07, 0.07, 0.02, 16]} />
      </Part>
      {/* Open cone standing in for the beam wash up the wall — translucent,
          because an opaque emissive cone reads as a white pillar from above. */}
      <Part slot="accentColor" position={[0, 1.5, 0]} emissiveIntensity={1.1} roughness={1} opacity={0.22}>
        <coneGeometry args={[0.5, 2.6, 20, 1, true]} />
      </Part>
    </group>
  )
}

function Candelabra(): React.JSX.Element {
  const arms = useMemo(
    () =>
      Array.from({ length: 5 }, (_, index) => {
        const angle = (index / 5) * Math.PI * 2
        const r = index === 0 ? 0 : 0.17
        return { index, x: Math.cos(angle) * r, z: Math.sin(angle) * r, h: index === 0 ? 0.28 : 0 }
      }),
    [],
  )
  return (
    <group>
      <Part slot="frameColor" position={[0, 0.03, 0]} metalness={0.7} roughness={0.3}>
        <cylinderGeometry args={[0.2, 0.23, 0.06, 20]} />
      </Part>
      <Part slot="frameColor" position={[0, 0.42, 0]} metalness={0.7} roughness={0.3}>
        <cylinderGeometry args={[0.04, 0.055, 0.78, 12]} />
      </Part>
      {arms.map((arm) => (
        <group key={arm.index}>
          <Part slot="fabricColor" position={[arm.x, 0.95 + arm.h, arm.z]} roughness={0.85}>
            <cylinderGeometry args={[0.022, 0.022, 0.28, 10]} />
          </Part>
          <Part
            slot="accentColor"
            position={[arm.x, 1.12 + arm.h, arm.z]}
            emissiveIntensity={2.6}
            roughness={0.2}
          >
            <sphereGeometry args={[0.032, 8, 8]} />
          </Part>
        </group>
      ))}
    </group>
  )
}

// -------------------------------------------------------------- flooring ----

/** Floor coverings sit a few millimetres up so they never z-fight the floor. */
function Carpet(): React.JSX.Element {
  return (
    <group>
      <Part slot="fabricColor" position={[0, 0.008, 0]} roughness={1} metalness={0}>
        <boxGeometry args={[4, 0.016, 3]} />
      </Part>
      <Part slot="accentColor" position={[0, 0.018, 0]} roughness={1} metalness={0}>
        <boxGeometry args={[3.7, 0.006, 2.7]} />
      </Part>
      {[1.52, -1.52].map((z) => (
        <Part key={z} slot="frameColor" position={[0, 0.012, z]} roughness={1}>
          <boxGeometry args={[4, 0.01, 0.08]} />
        </Part>
      ))}
    </group>
  )
}

function AisleRunner(): React.JSX.Element {
  const petals = useMemo(
    () =>
      Array.from({ length: 26 }, (_, index) => ({
        index,
        position: [
          jitter(index, 21) * 1.1,
          0.022,
          -4.6 + (index / 25) * 9.2 + jitter(index, 22) * 0.2,
        ] as Vector3Tuple,
      })),
    [],
  )
  return (
    <group>
      <Part slot="fabricColor" position={[0, 0.008, 0]} roughness={1} metalness={0}>
        <boxGeometry args={[1.4, 0.016, 10]} />
      </Part>
      {[0.64, -0.64].map((x) => (
        <Part key={x} slot="accentColor" position={[x, 0.018, 0]} roughness={1} metalness={0}>
          <boxGeometry args={[0.08, 0.008, 10]} />
        </Part>
      ))}
      {petals.map((petal) => (
        <Part key={petal.index} slot="frameColor" position={petal.position} roughness={1}>
          <circleGeometry args={[0.055, 6]} />
        </Part>
      ))}
    </group>
  )
}

/**
 * The stage: a skirted deck on a stepped plinth.
 *
 * Three stacked slabs read as a rug from above, which is what this was, and
 * the stage is the one piece the whole room points at. What makes a deck a
 * deck is the edge: a pleated skirt that catches light down its folds, a
 * nosing that overhangs it and throws a line of shadow, and a lower course
 * standing proud all round as a step up onto it.
 *
 * The step runs the whole way round rather than across the front, because
 * this primitive is placed by `alongWall`, which fixes which way its width
 * runs and not which way it faces — a front-only step would be steps into
 * the wall half the time. A plinth cannot be wrong from any side.
 */
const SKIRT_PLEATS = 14

function StageRiser(): React.JSX.Element {
  // Pleats down the skirt, on the long faces only: the ends are seen edge-on.
  const pleats = useMemo(
    () =>
      Array.from({ length: SKIRT_PLEATS }, (_, index) => ({
        index,
        x: -1.66 + (index / (SKIRT_PLEATS - 1)) * 3.32,
        // A fold is deeper in the middle of its run than at its edges.
        depth: 0.03 + Math.abs(Math.sin((index / (SKIRT_PLEATS - 1)) * Math.PI * 3.5)) * 0.035,
      })),
    [],
  )
  return (
    <group>
      {/* The step: a lower, wider course the deck stands on. */}
      <Part slot="frameColor" position={[0, 0.06, 0]} roughness={0.8}>
        <boxGeometry args={[3.6, 0.12, 2.4]} />
      </Part>
      {/* The skirted body, inset so the step shows all round. */}
      <Part slot="fabricColor" position={[0, 0.26, 0]} roughness={0.95}>
        <boxGeometry args={[3.24, 0.28, 2.04]} />
      </Part>
      {pleats.map((pleat) => (
        <group key={pleat.index}>
          <Part slot="fabricColor" position={[pleat.x, 0.26, 1.02 + pleat.depth / 2]} roughness={0.98}>
            <boxGeometry args={[0.16, 0.28, pleat.depth]} />
          </Part>
          <Part slot="fabricColor" position={[pleat.x, 0.26, -1.02 - pleat.depth / 2]} roughness={0.98}>
            <boxGeometry args={[0.16, 0.28, pleat.depth]} />
          </Part>
        </group>
      ))}
      {/* The nosing: overhangs the skirt and lays a shadow line under itself. */}
      <Part slot="accentColor" position={[0, 0.425, 0]} roughness={0.45} metalness={0.35}>
        <boxGeometry args={[3.44, 0.05, 2.24]} />
      </Part>
      {/* The deck you stand on, a shade proud of the nosing's inner edge. */}
      <Part slot="frameColor" position={[0, 0.46, 0]} roughness={0.55}>
        <boxGeometry args={[3.3, 0.02, 2.1]} />
      </Part>
    </group>
  )
}

// -------------------------------------------------------------- banquet -----

/**
 * The round banquet table: a floor-length cloth, a contrasting overlay and
 * eight charger plates. This is what a reception hall is mostly made of, and
 * it was the one thing the catalogue did not have.
 */
function RoundTable(): React.JSX.Element {
  const plates = useMemo(
    () =>
      Array.from({ length: 8 }, (_, index) => {
        const angle = (index / 8) * Math.PI * 2
        return { index, position: [Math.cos(angle) * 0.62, 0.79, Math.sin(angle) * 0.62] as Vector3Tuple }
      }),
    [],
  )
  return (
    <group>
      {/* Open-ended cone: the cloth falls to the floor and flares at the hem. */}
      <Part slot="fabricColor" position={[0, 0.38, 0]} roughness={0.96}>
        <cylinderGeometry args={[0.88, 0.94, 0.76, 36, 1, true]} />
      </Part>
      <Part slot="fabricColor" position={[0, 0.765, 0]} roughness={0.96}>
        <cylinderGeometry args={[0.9, 0.9, 0.03, 36]} />
      </Part>
      {/* Overlay: a band of the accent where a runner or lace topper sits. */}
      <Part slot="accentColor" position={[0, 0.782, 0]} roughness={0.9}>
        <cylinderGeometry args={[0.88, 0.88, 0.008, 36]} />
      </Part>
      <Part slot="fabricColor" position={[0, 0.788, 0]} roughness={0.96}>
        <cylinderGeometry args={[0.46, 0.46, 0.006, 36]} />
      </Part>
      {plates.map((plate) => (
        <Part key={plate.index} slot="frameColor" position={plate.position} metalness={0.5} roughness={0.35}>
          <cylinderGeometry args={[0.14, 0.14, 0.008, 20]} />
        </Part>
      ))}
    </group>
  )
}

/**
 * A table centrepiece: tall vase, a dome of blooms, tea lights at the foot.
 * Its origin is the table top — the planner sets y to the table's height.
 */
function Centerpiece(): React.JSX.Element {
  const place = useMemo(
    () =>
      (index: number): Vector3Tuple => {
        const angle = (index / 11) * Math.PI * 2
        const tier = Math.floor(index / 6)
        const r = 0.17 - tier * 0.07 + 0.03 * jitter(index, 21)
        return [Math.cos(angle) * r, 0.5 + tier * 0.1 + 0.04 * jitter(index, 22), Math.sin(angle) * r]
      },
    [],
  )
  return (
    <group>
      <Part slot="frameColor" position={[0, 0.2, 0]} metalness={0.6} roughness={0.25}>
        <cylinderGeometry args={[0.05, 0.08, 0.4, 14]} />
      </Part>
      {[0, 1, 2].map((index) => {
        const angle = (index / 3) * Math.PI * 2 + 0.4
        return (
          <Part
            key={index}
            slot="accentColor"
            position={[Math.cos(angle) * 0.17, 0.025, Math.sin(angle) * 0.17]}
            emissiveIntensity={1.4}
            roughness={0.4}
          >
            <cylinderGeometry args={[0.03, 0.03, 0.05, 10]} />
          </Part>
        )
      })}
      <Blooms count={11} radius={0.075} place={place} salt={7} />
    </group>
  )
}

/** A 6 m parquet dance floor: chequered tiles inside a metal trim. */
function DanceFloor(): React.JSX.Element {
  const tiles = useMemo(() => {
    const n = 6
    const size = 5.6 / n
    return Array.from({ length: n * n }, (_, index) => {
      const col = index % n
      const row = Math.floor(index / n)
      return {
        index,
        size,
        position: [-2.8 + size * (col + 0.5), 0.034, -2.8 + size * (row + 0.5)] as Vector3Tuple,
        slot: ((col + row) % 2 === 0 ? 'fabricColor' : 'accentColor') as DecorSlotId,
      }
    })
  }, [])
  return (
    <group>
      <Part slot="frameColor" position={[0, 0.015, 0]} roughness={0.55} metalness={0.35}>
        <boxGeometry args={[6, 0.03, 6]} />
      </Part>
      {tiles.map((tile) => (
        <Part key={tile.index} slot={tile.slot} position={tile.position} roughness={0.3} metalness={0.1}>
          <boxGeometry args={[tile.size - 0.03, 0.012, tile.size - 0.03]} />
        </Part>
      ))}
    </group>
  )
}

/**
 * A 6 m canopy of string lights: five wires, a bulb every forty centimetres,
 * sagging between anchors. Emissive only — seventy point lights would be
 * seventy shadow passes for a glow the spheres already give.
 */
function StringLights(): React.JSX.Element {
  const wires = useMemo(() => [-2.4, -1.2, 0, 1.2, 2.4], [])
  const bulbs = useMemo(() => {
    const per = 15
    const out: { index: number; position: Vector3Tuple }[] = []
    wires.forEach((z, w) => {
      for (let i = 0; i < per; i++) {
        const t = i / (per - 1)
        const sag = -0.3 * (1 - (2 * t - 1) ** 2)
        out.push({ index: w * per + i, position: [-2.8 + t * 5.6, -0.3 + sag, z] })
      }
    })
    return out
  }, [wires])
  return (
    <group>
      {wires.map((z) => (
        <Part key={z} slot="frameColor" position={[0, -0.2, z]} roughness={0.8}>
          <boxGeometry args={[5.6, 0.012, 0.012]} />
        </Part>
      ))}
      {bulbs.map((bulb) => (
        <Part key={bulb.index} slot="accentColor" position={bulb.position} emissiveIntensity={2.2} roughness={0.3}>
          <sphereGeometry args={[0.035, 8, 8]} />
        </Part>
      ))}
    </group>
  )
}

function Mandap(): React.JSX.Element {
  // Four gold pillars under a draped canopy with a pitched top and a valance
  // on every side; garlands swag between the pillar tops, with blooms at each.
  const pillars = useMemo(() => [[1.35, 0.95], [-1.35, 0.95], [1.35, -0.95], [-1.35, -0.95]] as const, [])
  const garland = useMemo(
    () =>
      (index: number): Vector3Tuple => {
        // Twelve beads to an edge, four edges, hung from the valance with a sag.
        const edge = Math.floor(index / 12)
        const t = (index % 12) / 11
        const y = 2.42 - 0.28 * (1 - (2 * t - 1) ** 2)
        if (edge === 0) return [-1.35 + t * 2.7, y, 0.99]
        if (edge === 1) return [-1.35 + t * 2.7, y, -0.99]
        if (edge === 2) return [1.39, y, -0.95 + t * 1.9]
        return [-1.39, y, -0.95 + t * 1.9]
      },
    [],
  )
  const crown = useMemo(
    () =>
      (index: number): Vector3Tuple => {
        const [x, z] = pillars[index % 4] as readonly [number, number]
        const angle = (Math.floor(index / 4) / 6) * Math.PI * 2
        return [x + Math.cos(angle) * 0.16, 2.6 + 0.05 * jitter(index, 41), z + Math.sin(angle) * 0.16]
      },
    [pillars],
  )
  return (
    <group>
      {pillars.map(([x, z]) => (
        <group key={`${x},${z}`}>
          <Part slot="frameColor" position={[x, 0.05, z]} metalness={0.6} roughness={0.35}>
            <cylinderGeometry args={[0.2, 0.24, 0.1, 16]} />
          </Part>
          <Part slot="frameColor" position={[x, 1.35, z]} metalness={0.6} roughness={0.35}>
            <cylinderGeometry args={[0.07, 0.09, 2.6, 14]} />
          </Part>
        </group>
      ))}
      <Part slot="fabricColor" position={[0, 2.68, 0]} roughness={0.95}>
        <boxGeometry args={[3.0, 0.06, 2.2]} />
      </Part>
      {/* A four-sided cone, turned so its ridges run to the corners: the pitched top. */}
      <Part slot="fabricColor" position={[0, 2.93, 0]} rotation={[0, Math.PI / 4, 0]} roughness={0.95}>
        <coneGeometry args={[1.9, 0.45, 4]} />
      </Part>
      {[
        [0, 1.1, 3.0, 0.05],
        [0, -1.1, 3.0, 0.05],
        [1.5, 0, 0.05, 2.2],
        [-1.5, 0, 0.05, 2.2],
      ].map(([x, z, w, d], index) => (
        <Part key={index} slot="accentColor" position={[x as number, 2.55, z as number]} roughness={0.9}>
          <boxGeometry args={[w as number, 0.24, d as number]} />
        </Part>
      ))}
      <Blooms count={48} radius={0.055} place={garland} salt={43} />
      <Blooms count={24} radius={0.09} place={crown} salt={47} />
    </group>
  )
}

function MarigoldGarland(): React.JSX.Element {
  // A swag of marigolds and roses between two hooks, high on the wall above
  // the drapes; like every wall piece, y is measured from the floor.
  const beads = useMemo(
    () =>
      (index: number): Vector3Tuple => {
        const t = index / 22
        return [-0.96 + t * 1.92, 2.5 - 0.36 * (1 - (2 * t - 1) ** 2), 0.08 + 0.02 * jitter(index, 51)]
      },
    [],
  )
  return (
    <group>
      {[-0.98, 0.98].map((x) => (
        <Part key={x} slot="frameColor" position={[x, 2.53, 0.03]} metalness={0.6} roughness={0.35}>
          <sphereGeometry args={[0.035, 8, 8]} />
        </Part>
      ))}
      <Blooms count={23} radius={0.06} place={beads} salt={53} />
    </group>
  )
}

// ---- Structures, stations and props: the pieces a wedding is built from.

function Pergola(): React.JSX.Element {
  const posts: Vector3Tuple[] = [[-1.9, 1.4, -1.9], [1.9, 1.4, -1.9], [-1.9, 1.4, 1.9], [1.9, 1.4, 1.9]]
  return (
    <group>
      {posts.map((position, i) => (
        <Part key={i} slot="frameColor" position={position} roughness={0.7}>
          <boxGeometry args={[0.14, 2.8, 0.14]} />
        </Part>
      ))}
      {[-1.9, 1.9].map((z) => (
        <Part key={z} slot="frameColor" position={[0, 2.74, z]} roughness={0.7}>
          <boxGeometry args={[4.0, 0.12, 0.14]} />
        </Part>
      ))}
      {[-1.4, -0.7, 0, 0.7, 1.4].map((x) => (
        <Part key={x} slot="accentColor" position={[x, 2.66, 0]} roughness={0.7}>
          <boxGeometry args={[0.08, 0.1, 4.0]} />
        </Part>
      ))}
    </group>
  )
}

function DomedCanopy(): React.JSX.Element {
  const posts: Vector3Tuple[] = [[-1.8, 1.4, -1.8], [1.8, 1.4, -1.8], [-1.8, 1.4, 1.8], [1.8, 1.4, 1.8]]
  return (
    <group>
      {posts.map((position, i) => (
        <Part key={i} slot="frameColor" position={position} roughness={0.5} metalness={0.4}>
          <cylinderGeometry args={[0.09, 0.11, 2.8, 12]} />
        </Part>
      ))}
      <Part slot="fabricColor" position={[0, 2.8, 0]} roughness={0.9}>
        <sphereGeometry args={[2.05, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2]} />
      </Part>
      <Part slot="accentColor" position={[0, 3.74, 0]} roughness={0.4} metalness={0.5}>
        <sphereGeometry args={[0.14, 12, 10]} />
      </Part>
    </group>
  )
}

function Tunnel(): React.JSX.Element {
  return (
    <group>
      {[-2.5, -1.25, 0, 1.25, 2.5].map((z) => (
        <group key={z} position={[0, 0, z]}>
          <Part slot="accentColor" position={[0, 1.6, 0]} rotation={[Math.PI / 2, 0, 0]} roughness={0.85}>
            <torusGeometry args={[1.5, 0.11, 8, 22, Math.PI]} />
          </Part>
        </group>
      ))}
      {[-1.5, 1.5].map((x) => (
        <Part key={x} slot="frameColor" position={[x, 1.6, 0]} rotation={[Math.PI / 2, 0, 0]} roughness={0.6}>
          <cylinderGeometry args={[0.05, 0.05, 6.0, 8]} />
        </Part>
      ))}
    </group>
  )
}

function RingArch(): React.JSX.Element {
  return (
    <group>
      <Part slot="frameColor" position={[0, 1.5, 0]} roughness={0.5} metalness={0.4}>
        <torusGeometry args={[1.15, 0.06, 10, 40]} />
      </Part>
      <Part slot="accentColor" position={[0, 2.35, 0]} rotation={[0, 0, 0.5]} roughness={0.85}>
        <torusGeometry args={[0.62, 0.13, 8, 20, Math.PI * 0.9]} />
      </Part>
      {[-0.55, 0.55].map((x) => (
        <Part key={x} slot="frameColor" position={[x, 0.17, 0]} roughness={0.6}>
          <boxGeometry args={[0.3, 0.34, 0.3]} />
        </Part>
      ))}
    </group>
  )
}

function OpenFrame(): React.JSX.Element {
  return (
    <group>
      {[-0.7, 0.7].map((x) => (
        <Part key={x} slot="frameColor" position={[x, 1.1, 0]} roughness={0.6}>
          <boxGeometry args={[0.1, 2.2, 0.16]} />
        </Part>
      ))}
      {[0.1, 2.15].map((y) => (
        <Part key={y} slot="frameColor" position={[0, y, 0]} roughness={0.6}>
          <boxGeometry args={[1.5, 0.1, 0.16]} />
        </Part>
      ))}
      <Part slot="accentColor" position={[0, 1.1, 0]} roughness={0.35} metalness={0.25} opacity={0.35}>
        <boxGeometry args={[1.3, 1.95, 0.02]} />
      </Part>
    </group>
  )
}

function SignPanel(): React.JSX.Element {
  return (
    <group>
      <Part slot="frameColor" position={[0, 0.3, 0]} roughness={0.5} metalness={0.3}>
        <boxGeometry args={[1.2, 0.6, 0.06]} />
      </Part>
      <Part slot="accentColor" position={[0, 0.3, 0.05]} emissiveIntensity={1.4}>
        <boxGeometry args={[1.0, 0.4, 0.02]} />
      </Part>
    </group>
  )
}

function EaselSign(): React.JSX.Element {
  return (
    <group>
      {[-0.28, 0.28].map((x) => (
        <Part key={x} slot="frameColor" position={[x, 0.82, 0.12]} rotation={[0.16, 0, 0]} roughness={0.7}>
          <boxGeometry args={[0.05, 1.66, 0.05]} />
        </Part>
      ))}
      <Part slot="frameColor" position={[0, 0.8, -0.2]} rotation={[-0.2, 0, 0]} roughness={0.7}>
        <boxGeometry args={[0.05, 1.6, 0.05]} />
      </Part>
      <Part slot="fabricColor" position={[0, 1.1, 0.16]} rotation={[0.16, 0, 0]} roughness={0.9}>
        <boxGeometry args={[0.62, 0.9, 0.03]} />
      </Part>
    </group>
  )
}

function Counter(): React.JSX.Element {
  return (
    <group>
      <Part slot="frameColor" position={[0, 0.53, 0]} roughness={0.7}>
        <boxGeometry args={[2.4, 1.06, 0.7]} />
      </Part>
      <Part slot="accentColor" position={[0, 1.08, 0]} roughness={0.35} metalness={0.3}>
        <boxGeometry args={[2.52, 0.05, 0.8]} />
      </Part>
      <Part slot="fabricColor" position={[0, 0.56, 0.36]} roughness={0.95}>
        <boxGeometry args={[2.3, 0.86, 0.02]} />
      </Part>
    </group>
  )
}

function ShelfUnit(): React.JSX.Element {
  return (
    <group>
      {[-0.96, 0.96].map((x) => (
        <Part key={x} slot="frameColor" position={[x, 1.0, 0]} roughness={0.7}>
          <boxGeometry args={[0.08, 2.0, 0.4]} />
        </Part>
      ))}
      {[0.4, 0.85, 1.3, 1.75].map((y) => (
        <Part key={y} slot="frameColor" position={[0, y, 0]} roughness={0.7}>
          <boxGeometry args={[2.0, 0.05, 0.4]} />
        </Part>
      ))}
      {[0.5, 0.95, 1.4].map((y) => (
        <Part key={y} slot="accentColor" position={[0, y, 0]} roughness={0.6}>
          <boxGeometry args={[1.7, 0.16, 0.24]} />
        </Part>
      ))}
    </group>
  )
}

function TieredStand(): React.JSX.Element {
  const tiers: readonly [number, number][] = [[0.36, 0.12], [0.28, 0.5], [0.2, 0.86], [0.13, 1.18]]
  return (
    <group>
      {tiers.map(([r, y], i) => (
        <group key={i}>
          <Part slot="fabricColor" position={[0, y + 0.12, 0]} roughness={0.85}>
            <cylinderGeometry args={[r, r, 0.24, 20]} />
          </Part>
          <Part slot="accentColor" position={[0, y + 0.25, 0]} roughness={0.6}>
            <cylinderGeometry args={[r + 0.02, r + 0.02, 0.03, 20]} />
          </Part>
        </group>
      ))}
      <Part slot="frameColor" position={[0, 0.05, 0]} roughness={0.4} metalness={0.5}>
        <cylinderGeometry args={[0.4, 0.42, 0.1, 20]} />
      </Part>
    </group>
  )
}

function FloorCushion(): React.JSX.Element {
  return (
    <group>
      <Part slot="fabricColor" position={[0, 0.09, 0]} roughness={0.95}>
        <boxGeometry args={[1.6, 0.18, 1.6]} />
      </Part>
      {[[-0.52, -0.52], [0.52, -0.52], [-0.52, 0.52], [0.52, 0.52]].map(([x, z], i) => (
        <Part key={i} slot="accentColor" position={[x, 0.3, z]} roughness={0.95}>
          <boxGeometry args={[0.44, 0.24, 0.44]} />
        </Part>
      ))}
      <Part slot="frameColor" position={[0, 0.28, -0.7]} rotation={[0, 0, Math.PI / 2]} roughness={0.95}>
        <cylinderGeometry args={[0.15, 0.15, 1.5, 14]} />
      </Part>
    </group>
  )
}

function Stool(): React.JSX.Element {
  return (
    <group>
      <Part slot="fabricColor" position={[0, 0.98, 0]} roughness={0.9}>
        <cylinderGeometry args={[0.2, 0.2, 0.14, 18]} />
      </Part>
      {[[-0.14, -0.14], [0.14, -0.14], [-0.14, 0.14], [0.14, 0.14]].map(([x, z], i) => (
        <Part key={i} slot="frameColor" position={[x, 0.46, z]} roughness={0.4} metalness={0.5}>
          <cylinderGeometry args={[0.018, 0.024, 0.92, 8]} />
        </Part>
      ))}
      <Part slot="frameColor" position={[0, 0.3, 0]} roughness={0.4} metalness={0.5}>
        <torusGeometry args={[0.16, 0.015, 6, 18]} />
      </Part>
    </group>
  )
}

function Throne(): React.JSX.Element {
  return (
    <group>
      <Part slot="fabricColor" position={[0, 0.46, 0]} roughness={0.95}>
        <boxGeometry args={[0.8, 0.2, 0.75]} />
      </Part>
      <Part slot="fabricColor" position={[0, 1.02, -0.32]} roughness={0.95}>
        <boxGeometry args={[0.8, 0.96, 0.14]} />
      </Part>
      <Part slot="accentColor" position={[0, 1.42, -0.32]} roughness={0.5} metalness={0.45}>
        <sphereGeometry args={[0.24, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2]} />
      </Part>
      {[-0.42, 0.42].map((x) => (
        <Part key={x} slot="frameColor" position={[x, 0.68, 0]} roughness={0.5} metalness={0.4}>
          <boxGeometry args={[0.08, 0.62, 0.7]} />
        </Part>
      ))}
      {[[-0.36, -0.32], [0.36, -0.32], [-0.36, 0.32], [0.36, 0.32]].map(([x, z], i) => (
        <Part key={i} slot="frameColor" position={[x, 0.18, z]} roughness={0.5} metalness={0.4}>
          <boxGeometry args={[0.08, 0.36, 0.08]} />
        </Part>
      ))}
    </group>
  )
}

function Lantern(): React.JSX.Element {
  return (
    <group>
      <Part slot="frameColor" position={[0, 0.4, 0]} roughness={0.4} metalness={0.6}>
        <cylinderGeometry args={[0.17, 0.13, 0.52, 8]} />
      </Part>
      <Part slot="accentColor" position={[0, 0.4, 0]} emissiveIntensity={1.1} opacity={0.8}>
        <cylinderGeometry args={[0.13, 0.1, 0.44, 8]} />
      </Part>
      <Part slot="frameColor" position={[0, 0.72, 0]} roughness={0.4} metalness={0.6}>
        <coneGeometry args={[0.18, 0.16, 8]} />
      </Part>
      <Part slot="frameColor" position={[0, 0.06, 0]} roughness={0.4} metalness={0.6}>
        <cylinderGeometry args={[0.15, 0.15, 0.12, 8]} />
      </Part>
    </group>
  )
}

function CandleCluster(): React.JSX.Element {
  const candles: readonly [number, number, number][] = [[-0.11, 0.17, -0.06], [0.1, 0.13, 0.04], [0, 0.2, 0.11]]
  return (
    <group>
      <Part slot="frameColor" position={[0, 0.02, 0]} roughness={0.35} metalness={0.6}>
        <cylinderGeometry args={[0.19, 0.2, 0.04, 20]} />
      </Part>
      {candles.map(([x, h, z], i) => (
        <group key={i}>
          <Part slot="fabricColor" position={[x, 0.04 + h / 2, z]} roughness={0.9}>
            <cylinderGeometry args={[0.045, 0.045, h, 14]} />
          </Part>
          <Part slot="accentColor" position={[x, 0.06 + h, z]} emissiveIntensity={2.2}>
            <sphereGeometry args={[0.022, 8, 6]} />
          </Part>
        </group>
      ))}
    </group>
  )
}

function Bowl(): React.JSX.Element {
  return (
    <group>
      <Part slot="frameColor" position={[0, 0.16, 0]} roughness={0.3} metalness={0.7}>
        <sphereGeometry args={[0.35, 22, 12, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2]} />
      </Part>
      <Part slot="accentColor" position={[0, 0.23, 0]} roughness={0.85}>
        <cylinderGeometry args={[0.3, 0.3, 0.03, 22]} />
      </Part>
      <Part slot="frameColor" position={[0, 0.02, 0]} roughness={0.3} metalness={0.7}>
        <cylinderGeometry args={[0.16, 0.19, 0.04, 18]} />
      </Part>
    </group>
  )
}

function VaseCluster(): React.JSX.Element {
  const vases: readonly [number, number, number][] = [[-0.08, 0.26, -0.04], [0.07, 0.34, 0.03], [0.01, 0.2, 0.09]]
  return (
    <group>
      {vases.map(([x, h, z], i) => (
        <group key={i}>
          <Part slot="frameColor" position={[x, h / 2, z]} roughness={0.3} metalness={0.65}>
            <cylinderGeometry args={[0.035, 0.05, h, 14]} />
          </Part>
          <Part slot="accentColor" position={[x, h + 0.03, z]} roughness={0.85}>
            <sphereGeometry args={[0.05, 10, 8]} />
          </Part>
        </group>
      ))}
    </group>
  )
}

function FireBowl(): React.JSX.Element {
  return (
    <group>
      <Part slot="frameColor" position={[0, 0.2, 0]} roughness={0.75}>
        <boxGeometry args={[0.8, 0.4, 0.8]} />
      </Part>
      <Part slot="frameColor" position={[0, 0.42, 0]} roughness={0.75}>
        <boxGeometry args={[0.9, 0.06, 0.9]} />
      </Part>
      <Part slot="accentColor" position={[0, 0.5, 0]} emissiveIntensity={2.4} opacity={0.85}>
        <coneGeometry args={[0.2, 0.26, 10]} />
      </Part>
    </group>
  )
}

function PottedPlant(): React.JSX.Element {
  const fronds = useMemo(() => Array.from({ length: 9 }, (_, i) => i), [])
  return (
    <group>
      <Part slot="frameColor" position={[0, 0.2, 0]} roughness={0.8}>
        <cylinderGeometry args={[0.28, 0.22, 0.4, 16]} />
      </Part>
      <Part slot="fabricColor" position={[0, 0.7, 0]} roughness={0.8}>
        <cylinderGeometry args={[0.04, 0.06, 0.62, 8]} />
      </Part>
      {fronds.map((i) => {
        const angle = (i / fronds.length) * Math.PI * 2
        const lean = 0.5 + 0.28 * jitter(i, 3)
        return (
          <Part
            key={i}
            slot="accentColor"
            position={[Math.cos(angle) * 0.34, 1.3 + 0.2 * jitter(i, 4), Math.sin(angle) * 0.34]}
            rotation={[lean * Math.sin(angle), -angle, lean * Math.cos(angle)]}
            roughness={0.85}
          >
            <boxGeometry args={[0.1, 0.03, 0.82]} />
          </Part>
        )
      })}
    </group>
  )
}

function HedgePanel(): React.JSX.Element {
  return (
    <group>
      <Part slot="frameColor" position={[0, 0.1, 0]} roughness={0.8}>
        <boxGeometry args={[1.2, 0.2, 0.4]} />
      </Part>
      <Part slot="accentColor" position={[0, 1.0, 0]} roughness={0.9}>
        <boxGeometry args={[1.16, 1.6, 0.36]} />
      </Part>
    </group>
  )
}

function Parasol(): React.JSX.Element {
  return (
    <group>
      <Part slot="frameColor" position={[0, 0.9, 0]} roughness={0.5} metalness={0.4}>
        <cylinderGeometry args={[0.03, 0.035, 1.8, 10]} />
      </Part>
      <Part slot="fabricColor" position={[0, 1.78, 0]} roughness={0.9}>
        <coneGeometry args={[0.6, 0.42, 14]} />
      </Part>
      <Part slot="accentColor" position={[0, 1.56, 0]} roughness={0.85}>
        <cylinderGeometry args={[0.6, 0.6, 0.05, 14]} />
      </Part>
      <Part slot="frameColor" position={[0, 2.0, 0]} roughness={0.4} metalness={0.5}>
        <sphereGeometry args={[0.06, 10, 8]} />
      </Part>
    </group>
  )
}

function AnimalStatue(): React.JSX.Element {
  return (
    <group>
      <Part slot="frameColor" position={[0, 0.1, 0]} roughness={0.7}>
        <boxGeometry args={[1.2, 0.2, 0.6]} />
      </Part>
      <Part slot="accentColor" position={[0, 0.72, 0]} roughness={0.45} metalness={0.4}>
        <boxGeometry args={[0.92, 0.72, 0.44]} />
      </Part>
      <Part slot="accentColor" position={[0.5, 0.98, 0]} roughness={0.45} metalness={0.4}>
        <sphereGeometry args={[0.26, 14, 10]} />
      </Part>
      <Part slot="accentColor" position={[0.68, 0.72, 0]} rotation={[0, 0, -0.5]} roughness={0.45} metalness={0.4}>
        <cylinderGeometry args={[0.06, 0.1, 0.5, 10]} />
      </Part>
      {[[-0.32, -0.16], [0.32, -0.16], [-0.32, 0.16], [0.32, 0.16]].map(([x, z], i) => (
        <Part key={i} slot="accentColor" position={[x, 0.36, z]} roughness={0.45} metalness={0.4}>
          <cylinderGeometry args={[0.1, 0.11, 0.42, 10]} />
        </Part>
      ))}
    </group>
  )
}

function Drum(): React.JSX.Element {
  return (
    <group>
      <Part slot="frameColor" position={[0, 0.3, 0]} rotation={[0, 0, Math.PI / 2]} roughness={0.7}>
        <cylinderGeometry args={[0.28, 0.28, 0.58, 20]} />
      </Part>
      {[-0.3, 0.3].map((x) => (
        <Part key={x} slot="fabricColor" position={[x, 0.3, 0]} rotation={[0, 0, Math.PI / 2]} roughness={0.85}>
          <cylinderGeometry args={[0.29, 0.29, 0.03, 20]} />
        </Part>
      ))}
      <Part slot="accentColor" position={[0, 0.3, 0]} rotation={[0, 0, Math.PI / 2]} roughness={0.6}>
        <torusGeometry args={[0.285, 0.022, 6, 20]} />
      </Part>
    </group>
  )
}

function Swing(): React.JSX.Element {
  return (
    <group>
      {[-0.82, 0.82].map((x) => (
        <group key={x}>
          <Part slot="frameColor" position={[x, 1.2, -0.42]} rotation={[0.3, 0, 0]} roughness={0.7}>
            <boxGeometry args={[0.1, 2.5, 0.1]} />
          </Part>
          <Part slot="frameColor" position={[x, 1.2, 0.42]} rotation={[-0.3, 0, 0]} roughness={0.7}>
            <boxGeometry args={[0.1, 2.5, 0.1]} />
          </Part>
        </group>
      ))}
      <Part slot="frameColor" position={[0, 2.36, 0]} rotation={[0, 0, Math.PI / 2]} roughness={0.7}>
        <cylinderGeometry args={[0.06, 0.06, 1.8, 12]} />
      </Part>
      {[-0.6, 0.6].map((x) => (
        <Part key={x} slot="accentColor" position={[x, 1.72, 0]} roughness={0.5} metalness={0.5}>
          <cylinderGeometry args={[0.014, 0.014, 1.3, 6]} />
        </Part>
      ))}
      <Part slot="fabricColor" position={[0, 1.04, 0]} roughness={0.9}>
        <boxGeometry args={[1.5, 0.1, 0.6]} />
      </Part>
      <Part slot="fabricColor" position={[0, 1.34, -0.26]} roughness={0.9}>
        <boxGeometry args={[1.5, 0.5, 0.08]} />
      </Part>
    </group>
  )
}

function Palanquin(): React.JSX.Element {
  return (
    <group>
      <Part slot="frameColor" position={[0, 0.5, 0]} rotation={[0, 0, Math.PI / 2]} roughness={0.5} metalness={0.4}>
        <cylinderGeometry args={[0.05, 0.05, 2.2, 10]} />
      </Part>
      <Part slot="frameColor" position={[0, 0.62, 0]} roughness={0.7}>
        <boxGeometry args={[1.3, 0.16, 1.0]} />
      </Part>
      <Part slot="fabricColor" position={[0, 0.94, 0]} roughness={0.95}>
        <boxGeometry args={[1.22, 0.5, 0.92]} />
      </Part>
      {[[-0.6, -0.42], [0.6, -0.42], [-0.6, 0.42], [0.6, 0.42]].map(([x, z], i) => (
        <Part key={i} slot="frameColor" position={[x, 1.24, z]} roughness={0.5} metalness={0.4}>
          <cylinderGeometry args={[0.035, 0.035, 0.6, 8]} />
        </Part>
      ))}
      <Part slot="accentColor" position={[0, 1.52, 0]} roughness={0.85}>
        <coneGeometry args={[0.86, 0.3, 4]} />
      </Part>
    </group>
  )
}

/**
 * The box each stand-in is drawn inside, width by depth by height in metres.
 *
 * A stand-in is geometry at a fixed size, but several items share one — a
 * ceremony chair and an armchair are both a chair, and there is no sense in
 * two nearly identical components differing only in their numbers. So the
 * shape is drawn once at the size of the item it is named after, and
 * `DecorStandIn` scales it to whatever item is actually being drawn.
 *
 * Without that the sharing was quietly wrong: a ceremony chair is 0.45 m
 * across and was drawn at the armchair's 0.85 m, half as wide again as the
 * space it reserves on the floor.
 */
export const PRIMITIVE_NATIVE: Readonly<Record<DecorPrimitiveKind, readonly [number, number, number]>> = {
  'lounge-sofa': [2.0, 0.85, 0.85],
  armchair: [0.85, 0.85, 0.9],
  'dining-table': [1.6, 0.9, 0.76],
  'cocktail-table': [0.76, 0.76, 1.1],
  'floral-arch': [2.4, 0.4, 2.6],
  'flower-wall': [2.4, 0.3, 2.4],
  'pedestal-arrangement': [0.44, 0.44, 1.6],
  'drape-panel': [2.2, 0.25, 3.0],
  'ceiling-drape': [6, 6, 0.8],
  chandelier: [0.9, 0.9, 1.0],
  uplight: [0.24, 0.24, 0.3],
  candelabra: [0.5, 0.5, 1.2],
  carpet: [4, 3, 0.02],
  'aisle-runner': [1.4, 10, 0.02],
  'stage-riser': [3.6, 2.4, 0.4],
  'round-table': [1.8, 1.8, 0.76],
  centerpiece: [0.45, 0.45, 0.55],
  'dance-floor': [6, 6, 0.03],
  'string-lights': [6, 6, 0.4],
  mandap: [3.0, 2.2, 3.0],
  'marigold-garland': [2.0, 0.25, 0.6],
  'potted-plant': [1.0, 1.0, 2.2],
  'hedge-panel': [1.2, 0.4, 1.8],
  'open-frame': [1.5, 0.5, 2.2],
  'ring-arch': [2.4, 0.4, 2.8],
  'counter': [2.4, 0.7, 1.1],
  'shelf-unit': [2.0, 0.4, 2.0],
  'tiered-stand': [0.8, 0.8, 1.5],
  'floor-cushion': [1.6, 1.6, 0.4],
  'stool': [0.4, 0.4, 1.05],
  'throne': [0.9, 0.85, 1.5],
  'lantern': [0.35, 0.35, 0.8],
  'candle-cluster': [0.4, 0.4, 0.45],
  'bowl': [0.7, 0.7, 0.3],
  'vase-cluster': [0.3, 0.3, 0.35],
  'fire-bowl': [0.8, 0.8, 0.5],
  'sign-panel': [1.2, 0.1, 0.6],
  'easel-sign': [0.7, 0.6, 1.7],
  'swing': [1.8, 1.0, 2.4],
  'palanquin': [2.2, 1.2, 1.6],
  'parasol': [1.2, 1.2, 2.0],
  'animal-statue': [1.2, 0.6, 1.4],
  'drum': [0.6, 0.6, 0.6],
  'pergola': [4.0, 4.0, 2.8],
  'tunnel': [3.0, 6.0, 3.2],
  'domed-canopy': [4.0, 4.0, 3.8],
}

const PRIMITIVES: Readonly<Record<DecorPrimitiveKind, () => React.JSX.Element>> = {
  'potted-plant': PottedPlant,
  'hedge-panel': HedgePanel,
  'open-frame': OpenFrame,
  'ring-arch': RingArch,
  'counter': Counter,
  'shelf-unit': ShelfUnit,
  'tiered-stand': TieredStand,
  'floor-cushion': FloorCushion,
  'stool': Stool,
  'throne': Throne,
  'lantern': Lantern,
  'candle-cluster': CandleCluster,
  'bowl': Bowl,
  'vase-cluster': VaseCluster,
  'fire-bowl': FireBowl,
  'sign-panel': SignPanel,
  'easel-sign': EaselSign,
  'swing': Swing,
  'palanquin': Palanquin,
  'parasol': Parasol,
  'animal-statue': AnimalStatue,
  'drum': Drum,
  'pergola': Pergola,
  'tunnel': Tunnel,
  'domed-canopy': DomedCanopy,
  mandap: Mandap,
  'marigold-garland': MarigoldGarland,
  'round-table': RoundTable,
  centerpiece: Centerpiece,
  'dance-floor': DanceFloor,
  'string-lights': StringLights,
  'lounge-sofa': LoungeSofa,
  armchair: Armchair,
  'dining-table': DiningTable,
  'cocktail-table': CocktailTable,
  'floral-arch': FloralArch,
  'flower-wall': FlowerWall,
  'pedestal-arrangement': PedestalArrangement,
  'drape-panel': DrapePanel,
  'ceiling-drape': CeilingDrape,
  chandelier: Chandelier,
  uplight: Uplight,
  candelabra: Candelabra,
  carpet: Carpet,
  'aisle-runner': AisleRunner,
  'stage-riser': StageRiser,
}

export function DecorPrimitive({ kind }: { readonly kind: DecorPrimitiveKind }): React.JSX.Element {
  const Component = PRIMITIVES[kind]
  return <Component />
}

/**
 * What an uploaded model shows before it arrives, or if it never does: a box
 * of the item's declared size, so the room reads right and the piece can be
 * selected, moved and recoloured meanwhile.
 */
export function DecorPlaceholder({ footprint, height }: { readonly footprint: readonly [number, number]; readonly height: number }): React.JSX.Element {
  return (
    <Part slot="frameColor" position={[0, height / 2, 0]} roughness={0.9}>
      <boxGeometry args={[footprint[0], height, footprint[1]]} />
    </Part>
  )
}

/** The parametric drawing of a catalogue item: its named primitive, or the placeholder box when it has none. */
export function DecorStandIn({ definition }: { readonly definition: DecorDefinition }): React.JSX.Element {
  if (definition.primitive === null) return <DecorPlaceholder footprint={definition.footprint} height={definition.height} />
  const native = PRIMITIVE_NATIVE[definition.primitive]
  const [width, depth] = definition.footprint
  return (
    <group scale={[width / native[0], definition.height / native[2], depth / native[1]]}>
      <DecorPrimitive kind={definition.primitive} />
    </group>
  )
}
