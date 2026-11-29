import { useMemo } from 'react'
import { useVenueStore } from '../../store/useVenueStore'
import type { SnapGuide } from '../../utils/decorSnap'

/**
 * The lines that say why a piece stopped where it did.
 *
 * A snap that happens silently reads as the tool fighting the hand: the piece
 * refuses the last centimetre and nothing explains it. One line through
 * whatever it caught on turns that into an offer the eye can accept or pull
 * away from.
 *
 * Amber for the building, which cannot move, and cyan for the other pieces,
 * which can — the two are worth telling apart at a glance while dragging.
 */
const COLOUR: Record<SnapGuide['kind'], string> = {
  wall: '#f0b429',
  centre: '#5ad1ff',
  edge: '#5ad1ff',
  align: '#5ad1ff',
  grid: '#5ad1ff',
  free: '#5ad1ff',
}

/** Wide enough to read against a floor, narrow enough to point at one line. */
const WIDTH_M = 0.035
/** Clear of the floor and of the contact shadows, under anything standing on it. */
const HEIGHT_M = 0.02

/**
 * Drawn as a flat ribbon rather than a `line`, because a GL line is one device
 * pixel wide on every platform that bothers to implement `lineWidth` at all,
 * and one pixel across a hall-sized floor is not visible.
 */
function Guide({ guide }: { readonly guide: SnapGuide }): React.JSX.Element | null {
  const length = Math.hypot(guide.bx - guide.ax, guide.by - guide.ay)
  if (length <= 1e-6) return null
  // Plan y is world −z, so a plan angle turns the other way about the world Y.
  const angle = Math.atan2(guide.by - guide.ay, guide.bx - guide.ax)
  return (
    <mesh
      position={[(guide.ax + guide.bx) / 2, HEIGHT_M, -(guide.ay + guide.by) / 2]}
      rotation={[-Math.PI / 2, 0, angle]}
      renderOrder={2}
    >
      <planeGeometry args={[length, WIDTH_M]} />
      <meshBasicMaterial
        color={COLOUR[guide.kind]}
        transparent
        opacity={0.85}
        depthWrite={false}
        depthTest={false}
        toneMapped={false}
      />
    </mesh>
  )
}

export function SnapGuides(): React.JSX.Element | null {
  const guides = useVenueStore((state) => state.snapGuides)
  // Keyed by geometry: the set is replaced wholesale on every pointer move, so
  // a stable key keeps React reusing the same two or three meshes rather than
  // remounting them sixty times a second.
  const drawn = useMemo(
    () => guides.map((guide) => ({ guide, key: `${guide.kind}:${guide.ax},${guide.ay},${guide.bx},${guide.by}` })),
    [guides],
  )
  if (drawn.length === 0) return null
  return (
    <>
      {drawn.map(({ guide, key }) => (
        <Guide key={key} guide={guide} />
      ))}
    </>
  )
}
