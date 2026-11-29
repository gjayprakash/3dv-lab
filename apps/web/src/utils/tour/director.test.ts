import { describe, expect, it } from 'vitest'
import { buildPlanGeometry } from './geometry'
import { deriveSemantics } from './semantics'
import { buildTourSpec, eyeHeightFor } from './director'
import { frameCount, poseAt, shotAt } from './player'
import { FOUR_ROOM_BOUNDS, FOUR_ROOM_PLAN, ONE_ROOM_BOUNDS, ONE_ROOM_PLAN, planBoundsOf, wall } from './fixtures'

const four = buildPlanGeometry(FOUR_ROOM_PLAN, FOUR_ROOM_BOUNDS)
const spec = buildTourSpec({
  geometry: four, bounds: FOUR_ROOM_BOUNDS, semantics: deriveSemantics(four), obstacles: [], reducedMotion: false,
})

/** Samples every walking pose densely, which is what the clearance claims rest on. */
function walkingPoses(): { x: number; y: number; height: number }[] {
  const out: { x: number; y: number; height: number }[] = []
  let start = 0
  for (const shot of spec.shots) {
    if (shot.kind === 'walk' || shot.kind === 'look') {
      const steps = Math.ceil(shot.seconds * spec.fps)
      for (let i = 0; i <= steps; i += 1) {
        const pose = poseAt(spec, start + (shot.seconds * i) / steps)
        out.push({ x: pose.position[0], y: -pose.position[2], height: pose.position[1] })
      }
    }
    start += shot.seconds
  }
  return out
}

describe('eyeHeightFor', () => {
  it('stands a person up in the plan rather than at a written-down height', () => {
    expect(eyeHeightFor(2.8)).toBeCloseTo(1.624, 3)
    expect(eyeHeightFor(12)).toBe(1.65)
    expect(eyeHeightFor(0)).toBe(1.55)
    expect(eyeHeightFor(Number.NaN)).toBe(1.55)
  })
})

describe('buildTourSpec', () => {
  it('is the same tour every time it is asked', () => {
    const again = buildTourSpec({
      geometry: four, bounds: FOUR_ROOM_BOUNDS, semantics: deriveSemantics(four), obstacles: [], reducedMotion: false,
    })
    expect(again).toEqual(spec)
  })

  it('reads as a storyboard: on foot from the door, and never off it', () => {
    const kinds = spec.shots.map((shot) => shot.kind)
    // No shot of the plan from above, at either end — the whole point of a
    // walkthrough is that it is walked.
    expect(kinds[0]).toBe('approach')
    expect(kinds.filter((kind) => kind === 'approach')).toHaveLength(1)
    expect(kinds[kinds.length - 1]).toBe('outro')
    const heights = spec.shots.flatMap((shot) => shot.keyframes.map((frame) => frame.position[1]))
    expect(Math.max(...heights)).toBeLessThan(2)
  })

  it('runs about a minute for a four-room plan', () => {
    expect(spec.totalDuration).toBeGreaterThan(40)
    expect(spec.totalDuration).toBeLessThan(75)
    expect(frameCount(spec)).toBe(Math.round(spec.totalDuration * spec.fps))
  })

  it('stops in every room exactly once', () => {
    const looked = spec.shots.filter((shot) => shot.kind === 'look')
    expect(looked).toHaveLength(four.rooms.length)
    expect(new Set(looked.map((shot) => shot.label)).size).toBe(looked.length)
  })

  it('never lifts the camera above head height once it has landed', () => {
    const eye = eyeHeightFor(FOUR_ROOM_BOUNDS.height)
    for (const pose of walkingPoses()) expect(pose.height).toBeLessThanOrEqual(eye + 0.05)
  })

  it('keeps the walk out of the walls', () => {
    for (const pose of walkingPoses()) {
      // A doorway is narrower than the margin by construction, so the floor is
      // what a 0.9 m opening physically allows at its middle.
      expect(four.clearanceAt({ x: pose.x, y: pose.y })).toBeGreaterThan(0.3)
    }
  })

  it('walks around furniture rather than through it', () => {
    const blocking = four.rooms.map((room) => ({ at: room.centre, radius: 0.9 }))
    const dodged = buildTourSpec({
      geometry: four, bounds: FOUR_ROOM_BOUNDS, semantics: deriveSemantics(four), obstacles: blocking, reducedMotion: false,
    })
    let start = 0
    for (const shot of dodged.shots) {
      if (shot.kind === 'walk' || shot.kind === 'look') {
        for (let i = 0; i <= 20; i += 1) {
          const pose = poseAt(dodged, start + (shot.seconds * i) / 20)
          for (const obstacle of blocking) {
            const away = Math.hypot(pose.position[0] - obstacle.at.x, -pose.position[2] - obstacle.at.y)
            // Clear of the footprint with room to spare. The full margin is a
            // target a blocked room centre cannot always give, but the camera
            // is never close enough to graze what is standing there.
            expect(away).toBeGreaterThan(obstacle.radius + 0.3)
          }
        }
      }
      start += shot.seconds
    }
  })

  it('takes the stride out when motion is reduced', () => {
    const still = buildTourSpec({
      geometry: four, bounds: FOUR_ROOM_BOUNDS, semantics: deriveSemantics(four), obstacles: [], reducedMotion: true,
    })
    expect(still.bobHeight).toBe(0)
    const eye = eyeHeightFor(FOUR_ROOM_BOUNDS.height)
    let start = 0
    for (const shot of still.shots) {
      if (shot.kind === 'walk') {
        for (let i = 0; i <= 10; i += 1) {
          expect(poseAt(still, start + (shot.seconds * i) / 10).position[1]).toBeCloseTo(eye, 6)
        }
      }
      start += shot.seconds
    }
  })

  it('starts outside the building and walks in', () => {
    const first = poseAt(spec, 0)
    const where = { x: first.position[0], y: -first.position[2] }
    expect(four.isOutside(where), 'the tour should open out in the open').toBe(true)

    const approach = spec.shots[0]
    expect(approach?.kind).toBe('approach')
    const standing = (seconds: number): { x: number; y: number } => {
      const pose = poseAt(spec, seconds)
      return { x: pose.position[0], y: -pose.position[2] }
    }
    // Properly outside, not loitering on the threshold: there are metres of
    // approach between the first frame and the doorway it walks through.
    let crossed: { x: number; y: number } | null = null
    for (let t = 0; t < (approach?.seconds ?? 0); t += 0.1) {
      const at = standing(t)
      if (four.isOutside(at)) continue
      crossed = at
      break
    }
    expect(crossed, 'the opening leg should get inside').not.toBeNull()
    expect(Math.hypot((crossed?.x ?? 0) - where.x, (crossed?.y ?? 0) - where.y)).toBeGreaterThan(3)
    // And once in, it stays in.
    for (let t = approach?.seconds ?? 0; t < spec.totalDuration; t += 0.5) {
      expect(four.isOutside(standing(t))).toBe(false)
    }
  })

  it('still arrives from outside when the plan has no doorway at all', () => {
    // A closed rectangle: no way in was ever drawn. The tour has to invent one
    // rather than give up and start in the middle of the room.
    const sealed = [wall('shell', [
      { x: -6, y: -4 }, { x: 6, y: -4 }, { x: 6, y: 4 }, { x: -6, y: 4 }, { x: -6, y: -4 },
    ])]
    const plan = buildPlanGeometry(sealed, ONE_ROOM_BOUNDS)
    expect(plan.openings.filter((opening) => opening.exterior)).toHaveLength(0)
    const tour = buildTourSpec({
      geometry: plan, bounds: ONE_ROOM_BOUNDS, semantics: deriveSemantics(plan), obstacles: [], reducedMotion: false,
    })
    const first = poseAt(tour, 0)
    expect(plan.isOutside({ x: first.position[0], y: -first.position[2] })).toBe(true)
    const last = poseAt(tour, tour.totalDuration - 0.1)
    expect(plan.isOutside({ x: last.position[0], y: -last.position[2] })).toBe(false)
  })

  it('shows every room, even one the plan gives no way into', () => {
    // A sealed box in the corner: a real room, and on a plan whose doors were
    // never drawn it is indistinguishable from an ordinary one. Leaving it out
    // would mean a tour of part of the venue, which is the worse answer.
    const sealedOff = [
      ...FOUR_ROOM_PLAN,
      wall('box', [{ x: 6, y: 1 }, { x: 9, y: 1 }, { x: 9, y: 4 }, { x: 6, y: 4 }, { x: 6, y: 1 }]),
    ]
    const plan = buildPlanGeometry(sealedOff, FOUR_ROOM_BOUNDS)
    const semantics = deriveSemantics(plan)
    const tour = buildTourSpec({
      geometry: plan, bounds: FOUR_ROOM_BOUNDS, semantics, obstacles: [], reducedMotion: false,
    })

    const sealed = plan.rooms.find((room) => room.centre.x > 6.5 && room.centre.y > 1.5)
    expect(sealed, 'the fixture should produce a sealed room').toBeDefined()
    expect(semantics.visitOrder).toContain(sealed?.id)
    const stoppedIn = tour.shots.filter((shot) => shot.kind === 'look').map((shot) => shot.label)
    const sealedName = semantics.rooms.find((room) => room.id === sealed?.id)?.name
    expect(stoppedIn).toContain(sealedName)
  })

  it('goes round through the doorway when the plan has one', () => {
    // The two north rooms share no door, so getting between them means back
    // down through the south pair. A straight line would cross two walls.
    const north = four.rooms.filter((room) => room.centre.y > 1)
    expect(north.length, 'the fixture should have two north rooms').toBe(2)
    const [left, right] = north
    const route = four.routeThrough(left!.centre, right!.centre)
    expect(route, 'they are connected, the long way round').not.toBeNull()
    const straight = Math.hypot(right!.centre.x - left!.centre.x, right!.centre.y - left!.centre.y)
    const walked = (route ?? []).reduce(
      (sum, point, i, all) => (i === 0 ? 0 : sum + Math.hypot(point.x - all[i - 1]!.x, point.y - all[i - 1]!.y)),
      0,
    )
    expect(walked).toBeGreaterThan(straight)
    // And every step of it is somewhere a person fits.
    for (const point of route ?? []) expect(four.clearanceAt(point)).toBeGreaterThan(0.25)
  })

  it('makes a tour of a single room, and none of an empty plan', () => {
    const one = buildPlanGeometry(ONE_ROOM_PLAN, ONE_ROOM_BOUNDS)
    const small = buildTourSpec({
      geometry: one, bounds: ONE_ROOM_BOUNDS, semantics: deriveSemantics(one), obstacles: [], reducedMotion: false,
    })
    expect(small.shots.filter((shot) => shot.kind === 'look')).toHaveLength(1)
    expect(small.totalDuration).toBeGreaterThan(10)

    const none = buildPlanGeometry([], planBoundsOf(5, 5))
    const empty = buildTourSpec({
      geometry: none, bounds: planBoundsOf(5, 5), semantics: deriveSemantics(none), obstacles: [], reducedMotion: false,
    })
    expect(empty.shots).toEqual([])
    expect(empty.totalDuration).toBe(0)
    // And nothing downstream trips over it.
    expect(frameCount(empty)).toBe(1)
    expect(shotAt(empty, 0)).toBeNull()
  })
})
