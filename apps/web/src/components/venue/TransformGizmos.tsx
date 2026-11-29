import { useEffect, useState } from 'react'
import * as THREE from 'three'
import { TransformControls } from '@react-three/drei'
import { useThree } from '@react-three/fiber'
import { useDecorCatalogStore } from '../../store/useDecorCatalogStore'
import { dominantScale, gizmoSizeFor, SCALE_STEP } from '../../utils/decorTransform'
import { useVenueStore } from '../../store/useVenueStore'

/**
 * Attaches drei's `TransformControls` to the selected decor item.
 *
 * The target is resolved from the scene graph by name instead of being threaded
 * through refs, so the gizmo does not care how items are rendered — only what
 * the store says is selected.
 */
/**
 * 5° on the ring, against 15° on the `[` and `]` keys — deliberately not the
 * same number.
 *
 * The ring is a continuous drag, and its snap is the resolution of the hand on
 * it; at 15° it goes notchy under the cursor and a 20° angle becomes
 * unreachable. A keypress is a decision rather than a motion, and 15° gives the
 * 24 orientations furniture is actually set to. The hard snap to a right angle
 * costs nothing here either way, because 90° is already a multiple of 5°.
 */
const RING_SNAP = Math.PI / 36

export function TransformGizmos(): React.JSX.Element | null {
  const scene = useThree((state) => state.scene)
  const viewportHeight = useThree((state) => state.size.height)
  const selectedDecorId = useVenueStore((state) => state.selectedDecorId)
  const decor = useVenueStore((state) => state.decor)
  const gizmoMode = useVenueStore((state) => state.gizmoMode)
  const updateDecor = useVenueStore((state) => state.updateDecor)
  const commitDecorEdit = useVenueStore((state) => state.commitDecorEdit)
  const setDraggingDecor = useVenueStore((state) => state.setDraggingDecor)

  const [target, setTarget] = useState<THREE.Object3D | null>(null)
  const selected = decor.find((item) => item.id === selectedDecorId) ?? null

  /**
   * Identity of the object the gizmo should be attached to.
   *
   * It used to carry the whole transform, because committing a drag remounted
   * the rigid body and replaced the very group the gizmo held. Moving no
   * longer remounts anything, so the only things that still swap the object
   * out are the three that remount the body or change which element carries
   * the transform: a different piece, a different scale, and hiding it — a
   * hidden item is a plain group rather than a body.
   *
   * Kept rather than deleted because those three are real. Without it the
   * gizmo holds a detached `Object3D` and three.js complains every frame.
   */
  const targetKey = selected
    ? [selected.id, selected.decorId, selected.visible, selected.scale].join('|')
    : null

  useEffect(() => {
    if (!selectedDecorId) {
      setTarget(null)
      return
    }
    setTarget(scene.getObjectByName(`decor:${selectedDecorId}`) ?? null)
  }, [scene, selectedDecorId, targetKey])

  // A target detached between renders would make three.js log on every frame.
  if (!target || !selected || !target.parent) return null

  const definition = useDecorCatalogStore.getState().byId.get(selected.decorId)
  // Ceiling pieces hang from a fixed height and floor pieces sit on the floor,
  // so vertical translation is only offered where it is meaningful.
  const allowVertical = definition?.mount === 'wall'

  /**
   * Commits on drag end only. Writing every intermediate frame into the store
   * would re-render the whole sidebar at 60 fps for no benefit — the gizmo
   * already moves the object live.
   */
  const commit = (): void => {
    updateDecor(selected.id, {
      position: [target.position.x, target.position.y, target.position.z],
      rotationY: target.rotation.y,
      // One figure from three handles; see `dominantScale`. Written on every
      // commit, not only in scale mode, so a value nudged by another gizmo's
      // handle can never be left behind on the object.
      scale: dominantScale(selected.scale, target.scale.x, target.scale.y, target.scale.z),
    })
    // Ends the coalescing window, so this drag is one undo and the next is
    // another rather than both folding into one.
    commitDecorEdit()
    setDraggingDecor(false)
  }

  /**
   * Keeps the object uniformly scaled while a scale drag is in flight.
   *
   * `TransformControls` writes one axis at a time, so without this a chair
   * goes oblong under the hand and snaps back on release, which reads as a
   * bug even though the committed value is right.
   */
  const even = (): void => {
    if (gizmoMode !== 'scale') return
    const largest = dominantScale(selected.scale, target.scale.x, target.scale.y, target.scale.z)
    target.scale.setScalar(largest)
  }

  return (
    <TransformControls
      object={target}
      mode={gizmoMode}
      // In scale mode every axis is offered and then evened up, because the
      // centre handle alone is a small target and the axis arrows are what the
      // hand reaches for.
      showY={gizmoMode === 'translate' ? allowVertical : true}
      showX={gizmoMode !== 'rotate'}
      showZ={gizmoMode !== 'rotate'}
      translationSnap={0.05}
      rotationSnap={RING_SNAP}
      scaleSnap={SCALE_STEP}
      // Measured in pixels rather than guessed: see `gizmoSizeFor`. A fixed
      // multiplier means a different gizmo on every window, and 1.6 put the
      // arrow tips 205 px out on a laptop — past the toolbar and off the frame.
      size={gizmoSizeFor(viewportHeight)}
      onObjectChange={even}
      onMouseDown={() => setDraggingDecor(true)}
      onMouseUp={commit}
    />
  )
}
