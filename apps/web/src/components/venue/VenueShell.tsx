import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { RigidBody } from '@react-three/rapier'
import type { ThreeEvent } from '@react-three/fiber'
import type { SurfaceColors, SurfaceId, SurfaceKind } from '../../types/venue'
import { useStore } from '../../store/useStore'
import { useVenueStore } from '../../store/useVenueStore'
import { useStudioUiStore } from '../../store/useStudioUiStore'
import { buildWallGeometries, planBounds } from '../../utils/wallGeometry'
import type { PlanBounds } from '../../utils/wallGeometry'
import {
  CEILING_SURFACE_ID,
  FLOOR_SURFACE_ID,
  defaultColorFor,
  wallSurfaceId,
} from '../../utils/venueSurfaces'

/** Margin around the plan's extents when sizing the floor slab, in metres. */
const FLOOR_MARGIN = 0.4

/**
 * Paints venue surfaces from the store, mutating materials in place.
 *
 * Nothing is re-created here: the effect writes colours (and swaps the mood
 * board texture) straight into materials that are already on the GPU.
 */
function useSurfacePainting(
  root: React.RefObject<THREE.Object3D | null>,
  colors: SurfaceColors,
  textured: readonly SurfaceId[],
  texture: THREE.Texture | null,
): void {
  useLayoutEffect(() => {
    const group = root.current
    if (!group) return

    group.traverse((child: THREE.Object3D) => {
      if (!(child as THREE.Mesh).isMesh) return
      const mesh = child as THREE.Mesh
      const surfaceId = mesh.userData['surface'] as SurfaceId | undefined
      const kind = mesh.userData['surfaceKind'] as SurfaceKind | undefined
      if (!surfaceId || !kind) return

      const material = mesh.material
      if (Array.isArray(material) || !('color' in material)) return
      const standard = material as THREE.MeshStandardMaterial

      const wantsTexture = textured.includes(surfaceId) && texture !== null
      const nextMap = wantsTexture ? texture : null

      // Adding or removing a map changes the shader's defines, so the program
      // must be recompiled — assigning `map` alone leaves the texture attached
      // but never sampled, and the surface renders flat.
      if (standard.map !== nextMap) {
        standard.map = nextMap
        standard.needsUpdate = true
      }
      // White under a texture, so the image shows its own colours.
      standard.color.set(wantsTexture ? '#ffffff' : (colors[surfaceId] ?? defaultColorFor(kind)))
    })
  }, [root, colors, textured, texture])
}

interface SlabProps {
  readonly id: SurfaceId
  readonly kind: SurfaceKind
  readonly bounds: PlanBounds
  readonly onSelect: (id: SurfaceId) => void
}

/** Floor and ceiling planes, sized to the plan's extents. */
function Slab({ id, kind, bounds, onSelect }: SlabProps): React.JSX.Element {
  const isCeiling = kind === 'ceiling'
  return (
    <mesh
      userData={{ surface: id, surfaceKind: kind }}
      name={id}
      position={[bounds.centerX, isCeiling ? bounds.height : 0, bounds.centerZ]}
      // The ceiling faces down, so it is rotated opposite to the floor.
      rotation={[isCeiling ? Math.PI / 2 : -Math.PI / 2, 0, 0]}
      receiveShadow={!isCeiling}
      onClick={(event: ThreeEvent<MouseEvent>) => {
        event.stopPropagation()
        onSelect(id)
      }}
    >
      <planeGeometry args={[bounds.width + FLOOR_MARGIN * 2, bounds.depth + FLOOR_MARGIN * 2]} />
      <meshStandardMaterial roughness={0.94} metalness={0} />
    </mesh>
  )
}

/**
 * The venue: the floor plan the user uploaded, extruded into a room.
 *
 * This is the same geometry the Floor Plan tool walks through — built from the
 * same `wallPaths` by the same shared builder — but extruded one mesh *per wall
 * run* rather than merged, so each wall carries its own material and can be
 * themed on its own.
 */
export function VenueShell(): React.JSX.Element | null {
  // Read straight from the floor-plan store: the plan is the venue.
  const wallPaths = useStore((state) => state.wallPaths)
  const surfaceColors = useVenueStore((state) => state.surfaceColors)
  const texturedSurfaces = useVenueStore((state) => state.texturedSurfaces)
  const texture = useVenueStore((state) => state.moodBoard.texture)
  const selectSurface = useVenueStore((state) => state.selectSurface)

  const editing = useStudioUiStore((state) => state.planEditorOpen)
  const toggleSelectedWall = useStudioUiStore((state) => state.toggleSelectedWall)
  const selectedWalls = useStudioUiStore((state) => state.selectedWalls)

  const ref = useRef<THREE.Group>(null)

  const walls = useMemo(() => buildWallGeometries(wallPaths), [wallPaths])
  const bounds = useMemo(() => planBounds(wallPaths), [wallPaths])

  // `useMemo` has no teardown, and ExtrudeGeometry holds GPU buffers.
  useEffect(
    () => () => {
      for (const wall of walls) wall.geometry.dispose()
    },
    [walls],
  )

  useSurfacePainting(ref, surfaceColors, texturedSurfaces, texture)

  /**
   * A new body whenever the geometry changes, not whenever the ids do.
   *
   * Rapier samples child geometry when a body mounts and never re-reads it, so
   * the body has to be replaced for the colliders to follow the walls. Keying
   * on the wall ids was enough while a plan only ever arrived whole; with an
   * editor it is not. Dragging a wall keeps every id and changes every vertex,
   * so the collider stayed where the wall used to be — a wall you can see and
   * walk through, and a gap you can see and cannot.
   *
   * Counting rebuilds rather than hashing vertices: `walls` is a fresh array
   * from `useMemo` exactly when the geometry has been rebuilt, so its identity
   * is already the signal.
   */
  const version = useRef(0)
  useMemo(() => {
    version.current += 1
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the identity of `walls` is the input, not its contents
  }, [walls])
  // Not while the editor is open. Remounting the body rebuilds a trimesh
  // collider for every wall in the venue, and doing that on each pointer event
  // of a drag would cost far more than the geometry it follows. It does not
  // need to: opening the editor leaves Walk mode, `Physics` is paused outside
  // it, and nothing can touch a collider in the meantime. Closing the editor
  // flips the key and the body comes back matching the walls.
  const shellKey = editing ? 'shell-editing' : `shell-${version.current}`

  if (!bounds || walls.length === 0) return null

  return (
    <group ref={ref} name="venue-shell">
      {/*
        The themable geometry is also what the player walks into: one fixed body
        with a trimesh per child mesh, rather than a second invisible collision
        copy that could drift out of step with what is on screen.
      */}
      <RigidBody key={shellKey} type="fixed" colliders="trimesh">
      <Slab id={FLOOR_SURFACE_ID} kind="floor" bounds={bounds} onSelect={selectSurface} />
      <Slab id={CEILING_SURFACE_ID} kind="ceiling" bounds={bounds} onSelect={selectSurface} />

      {walls.map((wall, index) => {
        const id = wallSurfaceId(wall.pathId)
        return (
          <mesh
            // Not the path id: a wall with a headered doorway is two entries
            // under one id, and two React children cannot share a key.
            key={`${wall.pathId}#${index}`}
            geometry={wall.geometry}
            userData={{ surface: id, surfaceKind: 'wall' }}
            name={id}
            castShadow
            receiveShadow
            onClick={(event: ThreeEvent<MouseEvent>) => {
              event.stopPropagation()
              // While the plan editor is open a wall is a thing to edit, not a
              // surface to paint. It resolves to the path rather than the mesh:
              // a wall with a headered doorway is two meshes and one wall.
              if (editing) toggleSelectedWall(wall.pathId, event.shiftKey)
              else selectSurface(id)
            }}
          >
            <meshStandardMaterial
              roughness={0.92}
              metalness={0}
              {...(selectedWalls.has(wall.pathId)
                ? { emissive: new THREE.Color('#f0b429'), emissiveIntensity: 0.35 }
                : {})}
            />
          </mesh>
        )
      })}
      </RigidBody>
    </group>
  )
}
