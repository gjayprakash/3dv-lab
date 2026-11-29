import { useMemo } from 'react'
import { Grid } from '@react-three/drei'
import type { PlanBounds } from '../../utils/wallGeometry'

/** Smallest ground extent, in metres, so an empty stage still feels like a space. */
const MIN_HALF_EXTENT = 60

/**
 * The grid ground the whole scene sits on.
 *
 * Present whether or not a plan is loaded. With no plan it is the stage — it
 * gives the camera something to orbit and establishes scale and up-direction.
 * With a plan it stays as the ground *around* the building, so the venue reads
 * as standing somewhere rather than floating in a void, and the 1 m grid stays
 * available as a ruler while arranging decor.
 */
export function GroundPlane({ bounds }: { readonly bounds: PlanBounds | null }): React.JSX.Element {
  const { halfExtent, centerX, centerZ } = useMemo(() => {
    if (!bounds) return { halfExtent: MIN_HALF_EXTENT, centerX: 0, centerZ: 0 }
    // Reach well past the plan so the building never sits on the ground's edge.
    const reach = Math.max(bounds.width, bounds.depth) * 1.6
    return {
      halfExtent: Math.max(MIN_HALF_EXTENT, reach),
      centerX: bounds.centerX,
      centerZ: bounds.centerZ,
    }
  }, [bounds])

  const size = halfExtent * 2

  return (
    <group name="ground-plane" position={[centerX, 0, centerZ]}>
      {/*
        A centimetre below y=0. The venue's own floor slab sits exactly at 0, and
        two coplanar surfaces would z-fight across the whole floor.
      */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.01, 0]} receiveShadow>
        <planeGeometry args={[size, size]} />
        <meshStandardMaterial color="#5b6168" roughness={1} metalness={0} />
      </mesh>

      <Grid
        args={[size, size]}
        position={[0, -0.006, 0]}
        cellSize={1}
        cellThickness={0.5}
        cellColor="#3c434b"
        sectionSize={5}
        sectionThickness={1}
        sectionColor="#4d5865"
        fadeDistance={halfExtent * 1.5}
        fadeStrength={1}
        followCamera={false}
        infiniteGrid={false}
      />
    </group>
  )
}
