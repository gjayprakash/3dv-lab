import * as THREE from 'three'

/**
 * What the upload modal works out about a model before anything is sent: is
 * it a glTF binary at all, how big is it in its own units, how heavy is it.
 * Pure, so the arithmetic that sets an object's real size has tests.
 */

/** Above this many triangles a model will drag the studio's frame rate; the modal warns, it does not refuse. */
export const TRIANGLE_WARNING = 200_000

/** Whether these bytes start like a glTF binary: the magic `glTF` and a 12-byte header at least. */
export function isGlbHeader(bytes: ArrayBuffer): boolean {
  if (bytes.byteLength < 12) return false
  const magic = new Uint8Array(bytes, 0, 4)
  // "glTF"
  return magic[0] === 0x67 && magic[1] === 0x6c && magic[2] === 0x54 && magic[3] === 0x46
}

export interface ModelMeasure {
  /** Native extents along x, y and z: width, height and depth in the model's own units. */
  readonly size: readonly [number, number, number]
  /** The bounds' centre, for framing the preview. */
  readonly center: readonly [number, number, number]
  readonly triangles: number
}

export function measureModel(root: THREE.Object3D): ModelMeasure {
  root.updateMatrixWorld(true)
  const box = new THREE.Box3().setFromObject(root)
  const size = box.getSize(new THREE.Vector3())
  const center = box.getCenter(new THREE.Vector3())
  let triangles = 0
  root.traverse((child: THREE.Object3D) => {
    if (!(child as THREE.Mesh).isMesh) return
    const geometry = (child as THREE.Mesh).geometry
    const count = geometry.index ? geometry.index.count : (geometry.getAttribute('position')?.count ?? 0)
    triangles += Math.floor(count / 3)
  })
  return { size: [size.x, size.y, size.z], center: [center.x, center.y, center.z], triangles }
}

/**
 * The factor that brings a model's native width to the real width the user
 * gave, in metres. A model with no width (a plane seen edge-on, an empty
 * file) is left at its native scale rather than blown up to infinity.
 */
export function baseScaleFor(widthMetres: number, nativeWidth: number): number {
  if (!(nativeWidth > 0) || !(widthMetres > 0)) return 1
  return widthMetres / nativeWidth
}

/**
 * A model's proportions are fixed, so stating one real dimension states them
 * all: the other two follow at the same scale. Native sizes of zero stay
 * zero, and a zero on the edited axis leaves the rest untouched.
 */
export function followSize(
  native: readonly [number, number, number],
  axis: 0 | 1 | 2,
  metres: number,
): readonly [number, number, number] {
  const nativeAxis = native[axis]
  if (!(nativeAxis > 0) || !(metres > 0)) return native
  const scale = metres / nativeAxis
  return [native[0] * scale, native[1] * scale, native[2] * scale]
}

/** Metres to three decimals, as the size fields show them. */
export function roundMetres(value: number): number {
  return Math.round(value * 1000) / 1000
}

/** Frees what a parsed model holds on the GPU once the preview is done with it. */
export function disposeModel(root: THREE.Object3D): void {
  root.traverse((child: THREE.Object3D) => {
    if (!(child as THREE.Mesh).isMesh) return
    const mesh = child as THREE.Mesh
    mesh.geometry.dispose()
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    for (const material of materials) material.dispose()
  })
}

/** One recolourable part of a model: every mesh that shares a name, since the studio paints by name. */
export interface ModelPart {
  readonly name: string
  readonly meshes: number
  readonly triangles: number
  /** Painted with an image; a slot colour tints it rather than replacing it. */
  readonly textured: boolean
}

/**
 * The parts a user can assign to colour slots, in scene order. GLTFLoader
 * gives every mesh a stable name — the node's, the mesh's, or `mesh_N` —
 * and de-duplicates within a file, so the names here are the keys the studio
 * will look up when it paints the placed model.
 */
export function partsOf(root: THREE.Object3D): ModelPart[] {
  const parts = new Map<string, { meshes: number; triangles: number; textured: boolean }>()
  root.traverse((child: THREE.Object3D) => {
    if (!(child as THREE.Mesh).isMesh) return
    const mesh = child as THREE.Mesh
    const geometry = mesh.geometry
    const count = geometry.index ? geometry.index.count : (geometry.getAttribute('position')?.count ?? 0)
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    const textured = materials.some((material) => 'map' in material && (material as { map?: unknown }).map != null)
    const entry = parts.get(mesh.name) ?? { meshes: 0, triangles: 0, textured: false }
    parts.set(mesh.name, { meshes: entry.meshes + 1, triangles: entry.triangles + Math.floor(count / 3), textured: entry.textured || textured })
  })
  return [...parts.entries()].map(([name, entry]) => ({ name, ...entry }))
}

/** The colours a model's materials had in the file, by mesh, so an unmapped part can be shown as it came. */
export type FileColors = ReadonlyMap<THREE.Mesh, readonly { readonly color: THREE.Color; readonly emissive: THREE.Color | null }[]>

export function rememberColors(root: THREE.Object3D): FileColors {
  const remembered = new Map<THREE.Mesh, { color: THREE.Color; emissive: THREE.Color | null }[]>()
  root.traverse((child: THREE.Object3D) => {
    if (!(child as THREE.Mesh).isMesh) return
    const mesh = child as THREE.Mesh
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    remembered.set(
      mesh,
      materials.map((material) => {
        const colorable = material as THREE.Material & { color?: THREE.Color; emissive?: THREE.Color }
        return {
          color: colorable.color instanceof THREE.Color ? colorable.color.clone() : new THREE.Color('#ffffff'),
          emissive: colorable.emissive instanceof THREE.Color ? colorable.emissive.clone() : null,
        }
      }),
    )
  })
  return remembered
}

/**
 * Puts the file's own colours back on every part that is not mapped to a
 * slot. The slot painter only ever paints mapped parts, so without this a
 * part taken out of a slot would keep the last slot colour it was given.
 * Works on whatever material the mesh holds now — the painter's clone or the
 * original — because it copies values rather than swapping objects.
 */
export function restoreColors(root: THREE.Object3D, remembered: FileColors, mapped: ReadonlySet<string>): void {
  root.traverse((child: THREE.Object3D) => {
    if (!(child as THREE.Mesh).isMesh || mapped.has(child.name)) return
    const mesh = child as THREE.Mesh
    const originals = remembered.get(mesh)
    if (!originals) return
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    materials.forEach((material, index) => {
      const original = originals[index]
      const colorable = material as THREE.Material & { color?: THREE.Color; emissive?: THREE.Color }
      if (!original) return
      if (colorable.color instanceof THREE.Color) colorable.color.copy(original.color)
      if (colorable.emissive instanceof THREE.Color && original.emissive) colorable.emissive.copy(original.emissive)
    })
  })
}
