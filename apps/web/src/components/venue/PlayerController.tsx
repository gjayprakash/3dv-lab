import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { useFrame, useThree } from '@react-three/fiber'
import { PointerLockControls } from '@react-three/drei'
import { CapsuleCollider, RigidBody } from '@react-three/rapier'
import type { RapierRigidBody } from '@react-three/rapier'
import type { Vector3Tuple } from '../../types'
import { useStore } from '../../store/useStore'
import { useKeyboard } from '../../hooks/useKeyboard'

/**
 * Body dimensions, in metres.
 *
 * The rigid body's origin sits at the player's feet, and the capsule is pushed
 * up by half its own height. Standing and crawling therefore share a ground
 * reference: shrinking the capsule lowers the head without dropping the feet
 * through the floor or leaving the player hovering.
 *
 * `halfHeight` is Rapier's half-height of the *cylindrical* section only, so
 * the full capsule stands `2 * (halfHeight + radius)` tall.
 */
interface Stance {
  readonly total: number
  readonly radius: number
  readonly eye: number
  readonly speed: number
}

const STANDING: Stance = { total: 1.8, radius: 0.3, eye: 1.6, speed: 3.2 }
const CRAWLING: Stance = { total: 0.4, radius: 0.18, eye: 0.4, speed: 1.1 }

const SPRINT_MULTIPLIER = 1.7
const JUMP_SPEED = 3.6
/** Vertical speed below which the player counts as standing on something. */
const GROUNDED_EPSILON = 0.15
/** Higher converges faster; used for the stand/crawl camera transition. */
const EYE_SMOOTHING = 12

const UP = new THREE.Vector3(0, 1, 0)

/**
 * Vertical field of view while walking, in degrees.
 *
 * The orbit view's 50° is a photographer's lens; at eye level inside a room it
 * feels like looking through a tube, and a hall reads as a corridor. 65° is
 * the low end of what first-person games use, wide enough to take a room in
 * without the barrel distortion that sets in past 75°.
 */
const WALK_FOV = 65

export interface PlayerControllerProps {
  /** Spawn point in world space; y is the player's feet. */
  readonly spawn?: Vector3Tuple
  /** Initial rotation about Y; 0 looks down -Z. */
  readonly yaw?: number
}

/**
 * First-person controller: a rotation-locked capsule driven by WASD, with the
 * camera pinned to it each frame.
 */
export function PlayerController({
  spawn = [0, 0.5, 0],
  yaw = 0,
}: PlayerControllerProps): React.JSX.Element {
  const bodyRef = useRef<RapierRigidBody>(null)
  const camera = useThree((state) => state.camera)
  const isCrawling = useStore((state) => state.isCrawling)
  const movement = useKeyboard()

  const stance = isCrawling ? CRAWLING : STANDING

  // Scratch vectors, reused every frame to keep the loop allocation-free.
  const forward = useRef(new THREE.Vector3())
  const right = useRef(new THREE.Vector3())
  const velocity = useRef(new THREE.Vector3())
  const eyeHeight = useRef(stance.eye)

  useEffect(() => {
    // The orbit and first-person views share one camera, so this component
    // borrows it: snapshot the overview framing, face the spawn's open line of
    // sight instead of inheriting the orbit angle, widen the lens for eye
    // level, and hand everything back on the way out so leaving Walk mode does
    // not strand the user inside a wall or zoomed in.
    const perspective = camera instanceof THREE.PerspectiveCamera ? camera : null
    const previous = {
      position: camera.position.clone(),
      quaternion: camera.quaternion.clone(),
      fov: perspective?.fov ?? WALK_FOV,
    }
    camera.rotation.set(0, yaw, 0)
    if (perspective) {
      perspective.fov = WALK_FOV
      perspective.updateProjectionMatrix()
    }
    return () => {
      camera.position.copy(previous.position)
      camera.quaternion.copy(previous.quaternion)
      if (perspective) {
        perspective.fov = previous.fov
        perspective.updateProjectionMatrix()
      }
    }
  }, [camera, yaw])

  useFrame((_, delta) => {
    const body = bodyRef.current
    if (!body) return

    const keys = movement.current
    const camForward = forward.current
    camera.getWorldDirection(camForward)
    camForward.y = 0
    if (camForward.lengthSq() < 1e-8) camForward.set(0, 0, -1)
    camForward.normalize()

    const camRight = right.current.crossVectors(camForward, UP).normalize()

    const inputZ = Number(keys.forward) - Number(keys.backward)
    const inputX = Number(keys.right) - Number(keys.left)

    const move = velocity.current.set(0, 0, 0)
    move.addScaledVector(camForward, inputZ)
    move.addScaledVector(camRight, inputX)
    if (move.lengthSq() > 0) {
      // Normalise so diagonals are not faster than the cardinals.
      move.normalize().multiplyScalar(stance.speed * (keys.sprint && !isCrawling ? SPRINT_MULTIPLIER : 1))
    }

    const current = body.linvel()
    const grounded = Math.abs(current.y) < GROUNDED_EPSILON
    const verticalSpeed = keys.jump && grounded && !isCrawling ? JUMP_SPEED : current.y

    // Drive velocity directly: gravity still applies on Y, but horizontal motion
    // is fully authored so the player does not slide or accumulate momentum.
    body.setLinvel({ x: move.x, y: verticalSpeed, z: move.z }, true)

    // Ease the eye height so toggling crawl reads as ducking, not teleporting.
    eyeHeight.current = THREE.MathUtils.damp(eyeHeight.current, stance.eye, EYE_SMOOTHING, delta)

    const feet = body.translation()
    camera.position.set(feet.x, feet.y + eyeHeight.current, feet.z)
  })

  return (
    <>
      <PointerLockControls makeDefault />
      <RigidBody
        ref={bodyRef}
        position={spawn}
        colliders={false}
        lockRotations
        enabledRotations={[false, false, false]}
        friction={0}
        restitution={0}
        canSleep={false}
        ccd
      >
        {/*
          Remounting on stance change is what actually resizes the player:
          Rapier reads collider args when the collider is created, so a new key
          is required for the 1.8 m capsule to become the 0.4 m crawl capsule.
        */}
        <CapsuleCollider
          key={isCrawling ? 'crawling' : 'standing'}
          args={[Math.max((stance.total - 2 * stance.radius) / 2, 0.01), stance.radius]}
          position={[0, stance.total / 2, 0]}
        />
      </RigidBody>
    </>
  )
}
