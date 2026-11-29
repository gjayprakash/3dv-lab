import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { useFrame, useThree } from '@react-three/fiber'
import type { TourShot } from '../../utils/cinematicTour'
import { useStore } from '../../store/useStore'

/** Ease in and out, so each shot starts and ends at rest rather than snapping. */
function smoothstep(t: number): number {
  return t * t * (3 - 2 * t)
}

/**
 * Drives the camera through the tour.
 *
 * Owns the camera outright while mounted — orbit controls and the gizmo are not
 * rendered in this mode, so nothing else writes to it. Shots cut rather than
 * blend, so the camera is teleported at each boundary and eased within it.
 */
export function CinematicCamera({ shots }: { readonly shots: readonly TourShot[] }): null {
  const camera = useThree((state) => state.camera)
  const playing = useStore((state) => state.tourPlaying)
  const shotIndex = useStore((state) => state.tourShotIndex)
  const setTourShotIndex = useStore((state) => state.setTourShotIndex)

  /** Seconds elapsed within the current shot. */
  const elapsed = useRef(0)
  const position = useRef(new THREE.Vector3())
  const target = useRef(new THREE.Vector3())

  // Scrubbing to another shot (or restarting) must not inherit the old time.
  useEffect(() => {
    elapsed.current = 0
  }, [shotIndex])

  useFrame((_, delta) => {
    if (shots.length === 0) return
    const shot = shots[Math.min(shotIndex, shots.length - 1)]
    if (!shot) return

    if (playing) elapsed.current += delta
    const t = smoothstep(Math.min(elapsed.current / shot.seconds, 1))

    position.current
      .set(shot.from[0], shot.from[1], shot.from[2])
      .lerp(new THREE.Vector3(shot.to[0], shot.to[1], shot.to[2]), t)
    target.current
      .set(shot.lookFrom[0], shot.lookFrom[1], shot.lookFrom[2])
      .lerp(new THREE.Vector3(shot.lookTo[0], shot.lookTo[1], shot.lookTo[2]), t)

    camera.position.copy(position.current)
    camera.lookAt(target.current)

    // Cut to the next shot, looping so the tour can be left running.
    if (playing && elapsed.current >= shot.seconds) {
      elapsed.current = 0
      setTourShotIndex((shotIndex + 1) % shots.length)
    }
  })

  return null
}
