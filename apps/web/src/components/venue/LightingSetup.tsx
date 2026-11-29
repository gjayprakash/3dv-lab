import { useEffect, useMemo, useState } from 'react'
import { ContactShadows, Environment } from '@react-three/drei'
import { useIsMobile } from '../../hooks/useBreakpoint'
import { useStore } from '../../store/useStore'
import { planBounds } from '../../utils/wallGeometry'

/** Sensible lighting when no plan is loaded yet. */
const FALLBACK = { width: 20, depth: 20, height: 2.8, centerX: 0, centerZ: 0 }

/**
 * A wedding hall's own light, self-hosted.
 *
 * Poly Haven's "Marry Hall", 1k, CC0 — the site's licence page covers HDRIs
 * explicitly and asks for nothing. Shipped from `public/` rather than fetched
 * from a CDN, which is what kept `<Environment>` out of here before: an
 * environment that needs the network is an app that fails offline. 1.5 MB is
 * what a decent one costs, and it buys every surface in the room a sky to
 * reflect instead of a flat fill.
 */
const HDRI = '/hdri/marry-hall-1k.hdr'

/**
 * Whether the environment map is actually there.
 *
 * Pre-flighted rather than wrapped in an error boundary: `<Environment>`
 * suspends and then throws when the file is missing, and a thrown promise in
 * the render tree is a blank canvas. The probe answers before the first frame
 * that would use it, and the old lights stand in without ceremony when the
 * answer is no.
 *
 * A ranged GET rather than a HEAD, because a static host that refuses HEAD —
 * several do, including this project's own dev server while it is starting —
 * would answer "no file" for a file that is plainly there, and the room would
 * quietly light itself flat in production. A server that honours the range
 * sends one byte; one that does not sends the file the environment was about
 * to fetch anyway, into the same cache.
 */
function useEnvironment(): boolean {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    let live = true
    fetch(HDRI, { headers: { Range: 'bytes=0-0' } })
      .then((response) => {
        if (live && response.ok) setReady(true)
      })
      .catch(() => {
        // Offline, or the file was not deployed. The lights below cover it.
      })
    return () => {
      live = false
    }
  }, [])
  return ready
}

/**
 * Room lighting, fitted to the extruded plan.
 *
 * Interiors are lit brightly on purpose. This is a tool for judging decor
 * colour against wall colour, so readable surfaces matter more than dramatic
 * contrast — a moody render would hide the thing being chosen. The
 * environment map makes that *truer* rather than darker: ivory cloth against
 * an ivory wall separates because each picks up a different part of the room,
 * which a hemisphere light cannot do at any intensity.
 *
 * With the environment doing the ambient work the fills come down hard —
 * leaving them where they were would wash the image out and undo the point.
 * The sun stays: it is what casts the shadows, and shadows are what make the
 * room read as a room.
 */
export function LightingSetup(): React.JSX.Element {
  const wallPaths = useStore((state) => state.wallPaths)
  const bounds = useMemo(() => planBounds(wallPaths) ?? FALLBACK, [wallPaths])
  const isMobile = useIsMobile()
  const lit = useEnvironment()
  // A 2048² depth map is 16 MB of texture and a full extra scene pass per
  // frame. Halving each axis on a phone keeps the shadows — which is what
  // makes the room read as a room — for a quarter of the fill.
  const shadowMap = isMobile ? 1024 : 2048

  const { width, depth, height, centerX, centerZ } = bounds
  // Shadow camera is fitted to the plan so the whole floor gets coverage at
  // usable resolution rather than the map being spread over empty space.
  const span = Math.max(width, depth) * 0.75

  return (
    <>
      {lit ? <Environment files={HDRI} environmentIntensity={0.85} /> : null}

      {/* Without the environment these carry the whole room, as they always did. */}
      <hemisphereLight args={['#f4ece0', '#4a443c', lit ? 0.35 : 1.5]} />
      <ambientLight intensity={lit ? 0.12 : 0.75} />

      <directionalLight
        // Steep rather than oblique: at a shallow angle the extruded walls
        // shadow their own rooms and the floor plan reads as a dark maze.
        position={[centerX + width * 0.3, height * 9, centerZ + depth * 0.3]}
        intensity={lit ? 1.25 : 1.9}
        color="#fff4e2"
        castShadow
        shadow-mapSize={[shadowMap, shadowMap]}
        shadow-bias={-0.0005}
        shadow-camera-left={-span}
        shadow-camera-right={span}
        shadow-camera-top={span}
        shadow-camera-bottom={-span}
        shadow-camera-near={0.5}
        shadow-camera-far={height * 12 + span * 2}
      />

      {/* Cool bounce from the opposite side so shadowed faces are not dead. */}
      <directionalLight
        position={[centerX - width, height * 3, centerZ - depth]}
        intensity={lit ? 0.25 : 0.75}
        color="#dce8f5"
      />

      {/*
        What stops a chair looking like it hovers. The sun's shadow map is
        spread over the whole plan and cannot resolve the dark under a table
        leg; this is a second, tiny pass that only does that.

        Rendered once rather than every frame: it is a full extra draw of the
        scene, which on a phone is the difference between a venue and a
        slideshow. `frames` counts renders, not seconds, so it re-bakes
        whenever React remounts it — and the key does that when the plan
        changes, which is the only time the shadows would be wrong.
      */}
      <ContactShadows
        key={`${width}x${depth}`}
        position={[centerX, 0.015, centerZ]}
        scale={Math.max(width, depth) * 1.2}
        resolution={isMobile ? 512 : 1024}
        frames={1}
        blur={2.4}
        far={1.8}
        opacity={0.45}
        color="#2a231c"
      />
    </>
  )
}
