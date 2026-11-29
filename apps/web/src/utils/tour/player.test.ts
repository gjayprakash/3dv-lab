import { describe, expect, it } from 'vitest'
import { buildPlanGeometry } from './geometry'
import { deriveSemantics } from './semantics'
import { buildTourSpec } from './director'
import { frameCount, poseAt, shotAt } from './player'
import type { TourSpec } from './types'
import { FOUR_ROOM_BOUNDS, FOUR_ROOM_PLAN } from './fixtures'

/** Where a shot starts, in seconds from the top of the tour. */
function shotStart(spec: TourSpec, index: number): number {
  let start = 0
  for (let i = 0; i < index && i < spec.shots.length; i += 1) start += spec.shots[i]?.seconds ?? 0
  return start
}

const four = buildPlanGeometry(FOUR_ROOM_PLAN, FOUR_ROOM_BOUNDS)
const spec = buildTourSpec({
  geometry: four, bounds: FOUR_ROOM_BOUNDS, semantics: deriveSemantics(four), obstacles: [], reducedMotion: false,
})

const TINY: TourSpec = {
  fps: 30,
  totalDuration: 2,
  bobHeight: 0,
  shots: [
    { id: 'a', kind: 'walk', label: 'A', seconds: 1, easing: 'linear',
      keyframes: [{ at: 0, position: [0, 1, 0], target: [0, 1, -1], fov: 60 }, { at: 1, position: [10, 1, 0], target: [10, 1, -1], fov: 60 }] },
    { id: 'b', kind: 'walk', label: 'B', seconds: 1, easing: 'linear',
      keyframes: [{ at: 0, position: [10, 1, 0], target: [10, 1, -1], fov: 60 }, { at: 1, position: [10, 1, 10], target: [10, 1, 11], fov: 70 }] },
  ],
}

describe('poseAt', () => {
  it('interpolates within a shot', () => {
    expect(poseAt(TINY, 0).position).toEqual([0, 1, 0])
    expect(poseAt(TINY, 0.5).position[0]).toBeCloseTo(5, 6)
    expect(poseAt(TINY, 1).position[0]).toBeCloseTo(10, 6)
  })

  it('does not jump across a shot boundary', () => {
    // The seam between shots is where a tour visibly snaps if the director and
    // the player disagree, so it is checked to a hair either side.
    const before = poseAt(TINY, 1 - 1e-4)
    const after = poseAt(TINY, 1 + 1e-4)
    for (const axis of [0, 1, 2]) {
      expect(Math.abs((after.position[axis] ?? 0) - (before.position[axis] ?? 0))).toBeLessThan(0.01)
      expect(Math.abs((after.target[axis] ?? 0) - (before.target[axis] ?? 0))).toBeLessThan(0.01)
    }
    expect(Math.abs(after.fov - before.fov)).toBeLessThan(0.05)
  })

  it('holds still outside the tour rather than throwing', () => {
    expect(poseAt(TINY, -5).position).toEqual([0, 1, 0])
    expect(poseAt(TINY, 500).position[2]).toBeCloseTo(10, 6)
  })

  it('has an answer for a spec with no shots', () => {
    const empty: TourSpec = { fps: 30, totalDuration: 0, shots: [], bobHeight: 0 }
    expect(poseAt(empty, 0).position).toHaveLength(3)
    expect(shotAt(empty, 0)).toBeNull()
    expect(frameCount(empty)).toBe(1)
  })

  it('sweeps a look shot out and back, ending where it began', () => {
    const look = spec.shots.find((shot) => shot.kind === 'look')
    const index = spec.shots.findIndex((shot) => shot.kind === 'look')
    const start = shotStart(spec, index)
    const seconds = look?.seconds ?? 0

    const heading = (t: number): number => {
      const pose = poseAt(spec, t)
      return Math.atan2(pose.target[0] - pose.position[0], pose.target[2] - pose.position[2])
    }
    const opening = heading(start + 0.001)
    expect(heading(start + seconds * 0.25)).not.toBeCloseTo(opening, 1)
    expect(heading(start + seconds * 0.999)).toBeCloseTo(opening, 1)
    // Standing still while it turns.
    expect(poseAt(spec, start + 0.001).position).toEqual(poseAt(spec, start + seconds * 0.5).position)
  })
})

describe('the whole real tour', () => {
  it('is continuous at every seam', () => {
    for (let index = 1; index < spec.shots.length; index += 1) {
      const seam = shotStart(spec, index)
      const before = poseAt(spec, seam - 1e-3)
      const after = poseAt(spec, seam + 1e-3)
      const moved = Math.hypot(
        (after.position[0] ?? 0) - (before.position[0] ?? 0),
        (after.position[1] ?? 0) - (before.position[1] ?? 0),
        (after.position[2] ?? 0) - (before.position[2] ?? 0),
      )
      expect(moved, `seam before shot ${index} (${spec.shots[index]?.id})`).toBeLessThan(0.15)
    }
  })

  it('never leaves a frame without a pose', () => {
    for (let frame = 0; frame < frameCount(spec); frame += 1) {
      const pose = poseAt(spec, frame / spec.fps)
      for (const axis of pose.position) expect(Number.isFinite(axis)).toBe(true)
      for (const axis of pose.target) expect(Number.isFinite(axis)).toBe(true)
      expect(pose.fov).toBeGreaterThan(10)
      expect(pose.fov).toBeLessThan(120)
    }
  })

  it('opens on the first shot and closes on the last', () => {
    expect(shotAt(spec, 0)?.index).toBe(0)
    expect(shotAt(spec, 0)?.shot.label).toBe('Coming in')
    expect(shotAt(spec, spec.totalDuration - 0.1)?.shot.label).toBe('The venue')
  })
})
