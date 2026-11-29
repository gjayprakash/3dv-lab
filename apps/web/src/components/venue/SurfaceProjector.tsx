import { useEffect } from 'react'
import type { RefObject } from 'react'
import * as THREE from 'three'
import { useThree } from '@react-three/fiber'
import type { MountSurface, SurfaceKind } from '../../types/venue'

export interface PlacementHit {
  readonly position: [number, number, number]
  /** Yaw that turns a wall-mounted item to face into the room. */
  readonly rotationY: number
}

/** Projects viewport coordinates onto the venue's surfaces. */
export interface SurfaceProjector {
  project(clientX: number, clientY: number, mount: MountSurface): PlacementHit | null
}

/**
 * Publishes a raycast helper to code living *outside* the Canvas.
 *
 * HTML5 drag events fire on the wrapping DOM element and never become
 * react-three-fiber pointer events, so a drop handler has no other way to ask
 * "where in the room is the cursor?".
 *
 * It raycasts the real shell meshes rather than a mathematical plane, which is
 * what lets a drape land on the wall it was dropped on, facing the room.
 */
export function SurfaceProjectorBridge({
  handle,
  ceilingHeight,
}: {
  readonly handle: RefObject<SurfaceProjector | null>
  readonly ceilingHeight: number
}): null {
  const camera = useThree((state) => state.camera)
  const scene = useThree((state) => state.scene)
  const domElement = useThree((state) => state.gl.domElement)

  useEffect(() => {
    const raycaster = new THREE.Raycaster()
    const ndc = new THREE.Vector2()
    const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)
    const fallbackHit = new THREE.Vector3()

    handle.current = {
      project(clientX: number, clientY: number, mount: MountSurface): PlacementHit | null {
        const rect = domElement.getBoundingClientRect()
        if (rect.width === 0 || rect.height === 0) return null
        ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1
        ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1
        raycaster.setFromCamera(ndc, camera)

        const shell = scene.getObjectByName('venue-shell')
        const hits = shell ? raycaster.intersectObject(shell, true) : []

        for (const hit of hits) {
          const kind = hit.object.userData['surfaceKind'] as SurfaceKind | undefined
          if (!kind) continue

          if (mount === 'wall') {
            if (kind !== 'wall') continue
            // Nudge off the wall so the item does not z-fight it, and face the
            // hit face's normal, which points out of the wall into the room.
            const normal = hit.face
              ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld)
              : new THREE.Vector3(0, 0, 1)
            // Extruded walls have a top face; a drape dropped on one belongs on
            // the side, so a near-vertical normal is not a valid mounting face.
            if (Math.abs(normal.y) > 0.7) continue
            const position = hit.point.clone().addScaledVector(normal, 0.06)
            return {
              position: [position.x, position.y, position.z],
              rotationY: Math.atan2(normal.x, normal.z),
            }
          }

          if (mount === 'ceiling') {
            // Hang above whatever was pointed at, floor or ceiling alike.
            if (kind === 'wall') continue
            return { position: [hit.point.x, ceilingHeight, hit.point.z], rotationY: 0 }
          }

          if (kind === 'floor') {
            return { position: [hit.point.x, 0, hit.point.z], rotationY: 0 }
          }
        }

        // Nothing was hit — fall back to the ground plane so a drop just past
        // the shell still resolves instead of being silently discarded.
        if (!raycaster.ray.intersectPlane(floorPlane, fallbackHit)) return null
        if (mount === 'ceiling') {
          return { position: [fallbackHit.x, ceilingHeight, fallbackHit.z], rotationY: 0 }
        }
        return { position: [fallbackHit.x, 0, fallbackHit.z], rotationY: 0 }
      },
    }

    return () => {
      handle.current = null
    }
  }, [camera, scene, domElement, handle, ceilingHeight])

  return null
}
