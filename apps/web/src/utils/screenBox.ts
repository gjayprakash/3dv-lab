import * as THREE from 'three'
import type { ScreenRect } from './toolbarAnchor'

/**
 * An object's extent on screen.
 *
 * Split from the placement maths because this half needs three.js and that
 * half does not, and because the two are re-run at very different rates: the
 * local box is measured once per piece, the projection once per frame.
 */

/**
 * The object's bounding box in *its own* space.
 *
 * `Box3.setFromObject` returns a world-space box, which is no use to cache:
 * it changes whenever the piece moves or turns, so it would have to be rebuilt
 * every frame, and walking the mesh tree every frame is exactly the cost this
 * avoids. Unioning each child's geometry box through the child's transform
 * *relative to the object* gives a box that only changes when the geometry or
 * the scale does.
 */
export function localBoxOf(object: THREE.Object3D): THREE.Box3 {
  const box = new THREE.Box3()
  object.updateWorldMatrix(true, true)
  const inverse = object.matrixWorld.clone().invert()
  const toLocal = new THREE.Matrix4()
  const corner = new THREE.Box3()
  object.traverse((child) => {
    const mesh = child as THREE.Mesh
    if (!mesh.isMesh || !mesh.geometry) return
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox()
    const bounds = mesh.geometry.boundingBox
    if (!bounds) return
    toLocal.multiplyMatrices(inverse, mesh.matrixWorld)
    corner.copy(bounds).applyMatrix4(toLocal)
    box.union(corner)
  })
  return box
}

const CORNER = new THREE.Vector3()

/**
 * Where that box lands on screen, as a rectangle around all eight corners.
 *
 * Eight projections and a min/max — cheap enough for every frame, which is the
 * point of caching the box it is given.
 *
 * A corner behind the camera projects to nonsense — the perspective divide
 * flips its sign and the rectangle comes back inside out. Rather than report a
 * lie or refuse to answer, a box the camera is *inside* is reported as filling
 * the viewport, which it does: the placement code then takes that as "nothing
 * fits" and pins the card to an edge, which is the right answer for a piece
 * you are standing in the middle of. Only a box entirely behind the lens
 * returns null, and that is a card the renderer has already hidden.
 */
export function projectBox(
  box: THREE.Box3,
  matrixWorld: THREE.Matrix4,
  camera: THREE.Camera,
  viewport: { readonly width: number; readonly height: number },
): ScreenRect | null {
  if (box.isEmpty()) return null
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  let behind = 0
  for (let bit = 0; bit < 8; bit++) {
    CORNER.set(
      bit & 1 ? box.max.x : box.min.x,
      bit & 2 ? box.max.y : box.min.y,
      bit & 4 ? box.max.z : box.min.z,
    )
    CORNER.applyMatrix4(matrixWorld).applyMatrix4(camera.matrixWorldInverse)
    if (CORNER.z > -1e-4) {
      behind += 1
      continue
    }
    CORNER.applyMatrix4(camera.projectionMatrix)
    const x = ((CORNER.x + 1) / 2) * viewport.width
    const y = ((1 - CORNER.y) / 2) * viewport.height
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  if (behind === 8) return null
  if (behind > 0) return { minX: 0, minY: 0, maxX: viewport.width, maxY: viewport.height }
  return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null
}
