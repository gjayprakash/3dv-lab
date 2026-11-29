import type * as THREE from 'three'

/**
 * A handle on the live scene, for code that is not inside the canvas.
 *
 * The button that starts a render sits in the header, outside the React tree
 * react-three-fiber owns, so it cannot reach the scene through a hook. One
 * module-level handle, published by a component that *is* inside the canvas, is
 * the smallest thing that bridges that — smaller than putting a mutable
 * three.js object into a store that exists to hold serialisable state.
 */

let current: THREE.Scene | null = null

export function publishTourStage(scene: THREE.Scene | null): void {
  current = scene
}

/** The scene as it stands, or null when the studio is not mounted. */
export function tourStage(): THREE.Scene | null {
  return current
}
