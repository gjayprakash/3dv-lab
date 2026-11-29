import { useLayoutEffect } from 'react'
import type { RefObject } from 'react'
import * as THREE from 'three'
import type { DecorColors, DecorSlotId } from '../../types/venue'

/** Materials this hook has cloned, so an instance never repaints a shared one. */
const OWNED = new WeakSet<THREE.Material>()

type Colorable = THREE.Material & {
  color: THREE.Color
  emissive?: THREE.Color
  emissiveIntensity?: number
}

function isColorable(material: THREE.Material): material is Colorable {
  return 'color' in material && (material as { color?: unknown }).color instanceof THREE.Color
}

/**
 * Gives a mesh its own material.
 *
 * `useGLTF` caches one scene graph per URL and clones share its materials, so
 * recolouring one placed sofa would otherwise recolour every sofa in the room.
 * Primitives get a fresh material per JSX element already, so the WeakSet makes
 * this a no-op for them.
 */
function takeOwnership(mesh: THREE.Mesh): void {
  if (Array.isArray(mesh.material)) {
    mesh.material = mesh.material.map((entry) => {
      if (OWNED.has(entry)) return entry
      const copy = entry.clone()
      OWNED.add(copy)
      return copy
    })
    return
  }
  if (!OWNED.has(mesh.material)) {
    const copy = mesh.material.clone()
    OWNED.add(copy)
    mesh.material = copy
  }
}

function resolveSlot(
  mesh: THREE.Mesh,
  nodeSlots: Readonly<Record<string, DecorSlotId>> | undefined,
  fallback: DecorSlotId | undefined,
): DecorSlotId | null {
  // Primitives self-declare; loaded models bind by node name from the catalogue.
  const tagged = mesh.userData['slot']
  if (typeof tagged === 'string') return tagged as DecorSlotId
  const named = nodeSlots?.[mesh.name]
  if (named) return named

  /*
    An ingested mesh names its nodes whatever its author named them, and
    almost none of the catalogue maps them — so without this every one of
    those models ignored the couple's palette and rendered in the colour it
    was baked with. The marigold garland came out of the ingest as a string
    of white flowers and stayed white whatever the board said, which was the
    most visually wrong thing in the room.

    A slot colour multiplies the material's map rather than replacing it, so
    a textured mesh keeps its detail and takes the hue: white blooms become
    marigold, and the veining stays. The cost is that a model with several
    materials takes one colour across all of them. For decor whose whole
    purpose is matching a palette that is the right trade — a chair in the
    wrong wood beats a chair that ignores the scheme — and a model that needs
    its parts told apart can still say so with `nodeSlots`.
  */
  return fallback ?? null
}
function paint(material: THREE.Material, color: THREE.Color): void {
  if (!isColorable(material)) return
  material.color.copy(color)
  // Glowing parts (flames, beams, bulbs) take the slot colour too, so a warm
  // swatch reads as warm light rather than a white bulb with a tinted shade.
  if (material.emissive && (material.emissiveIntensity ?? 0) > 0) {
    material.emissive.copy(color)
  }
}

/**
 * Applies mood-board colours to every mesh under `root`, mutating materials in
 * place.
 *
 * Nothing is re-downloaded and no geometry or mesh is re-instantiated: the
 * effect writes new values into the materials that are already on the GPU. A
 * layout effect, not a passive one, so the colour is right on the first painted
 * frame instead of flashing the previous theme.
 */
export function useDecorSlots(
  root: RefObject<THREE.Object3D | null>,
  colors: DecorColors,
  nodeSlots?: Readonly<Record<string, DecorSlotId>>,
  /** Slot for a model's untextured meshes when the catalogue maps none by name. */
  fallback?: DecorSlotId,
): void {
  useLayoutEffect(() => {
    const group = root.current
    if (!group) return

    const cache = new Map<DecorSlotId, THREE.Color>()
    const colorFor = (slot: DecorSlotId): THREE.Color => {
      let value = cache.get(slot)
      if (!value) {
        value = new THREE.Color(colors[slot])
        cache.set(slot, value)
      }
      return value
    }

    group.traverse((child: THREE.Object3D) => {
      if (!(child as THREE.Mesh).isMesh) return
      const mesh = child as THREE.Mesh
      const slot = resolveSlot(mesh, nodeSlots, fallback)
      if (!slot) return

      takeOwnership(mesh)
      const color = colorFor(slot)
      if (Array.isArray(mesh.material)) mesh.material.forEach((entry) => paint(entry, color))
      else paint(mesh.material, color)
    })
  }, [root, colors, nodeSlots, fallback])
}
