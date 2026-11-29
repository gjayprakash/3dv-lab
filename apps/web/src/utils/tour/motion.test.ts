import { describe, expect, it } from 'vitest'
import { buildPlanGeometry } from './geometry'
import { deriveSemantics } from './semantics'
import { buildTourSpec, WALK_SPEED } from './director'
import { poseAt } from './player'
import { arcLengths, headings, relax, resample } from './path'
import type { Obstacle } from './path'
import { FOUR_ROOM_BOUNDS, FOUR_ROOM_PLAN } from './fixtures'

/**
 * A plan with enough in it that the walk has to weave, turn back on itself and
 * stop several times — which is where every kind of roughness came from.
 */
const furniture: Obstacle[] = []
for (let x = -8.5; x <= 8.5; x += 2.1) {
  for (let y = -3.6; y <= 3.6; y += 2.3) {
    if (Math.abs(x) < 1.2 || Math.abs(y) < 1.2) continue
    furniture.push({ at: { x, y }, radius: 0.45 })
  }
}
const four = buildPlanGeometry(FOUR_ROOM_PLAN, FOUR_ROOM_BOUNDS)
const spec = buildTourSpec({
  geometry: four, bounds: FOUR_ROOM_BOUNDS, semantics: deriveSemantics(four), obstacles: furniture,
  reducedMotion: false,
})

/** What the camera actually does, frame by frame, as the renderer will ask for it. */
function motion(): { speed: number[]; turn: number[]; walking: boolean[] } {
  const speed: number[] = []
  const turn: number[] = []
  const walking: boolean[] = []
  const frames = Math.round(spec.totalDuration * spec.fps)
  let previous: { position: number[]; look: number[] } | null = null
  let elapsed = 0
  let shot = 0
  for (let frame = 0; frame < frames; frame += 1) {
    const seconds = frame / spec.fps
    while (spec.shots[shot] && seconds >= elapsed + spec.shots[shot]!.seconds) {
      elapsed += spec.shots[shot]!.seconds
      shot += 1
    }
    const kind = spec.shots[shot]?.kind
    const pose = poseAt(spec, seconds)
    const away = [
      pose.target[0] - pose.position[0], pose.target[1] - pose.position[1], pose.target[2] - pose.position[2],
    ]
    const size = Math.hypot(away[0]!, away[1]!, away[2]!) || 1
    const look = [away[0]! / size, away[1]! / size, away[2]! / size]
    if (previous) {
      speed.push(
        Math.hypot(pose.position[0] - previous.position[0]!, pose.position[2] - previous.position[2]!) * spec.fps,
      )
      const dot = look[0]! * previous.look[0]! + look[1]! * previous.look[1]! + look[2]! * previous.look[2]!
      turn.push(Math.acos(Math.min(1, Math.max(-1, dot))))
      walking.push(kind === 'walk' || kind === 'approach')
    }
    previous = { position: pose.position as unknown as number[], look }
  }
  return { speed, turn, walking }
}

const degrees = (radians: number): number => (radians * 180) / Math.PI

describe('how the tour moves', () => {
  const { speed, turn, walking } = motion()

  it('walks at a walking pace, without breaking into a run in the middle', () => {
    const afoot = speed.filter((_, i) => walking[i])
    expect(afoot.length).toBeGreaterThan(200)
    // The ease has to get up to pace and back down inside the leg, so the
    // middle always runs a little over. A little is the whole point: the cubic
    // this replaced peaked at three times the average.
    expect(Math.max(...afoot)).toBeLessThan(WALK_SPEED * 1.5)
    expect(Math.max(...afoot)).toBeGreaterThan(WALK_SPEED)
  })

  it('never whips the view round', () => {
    expect(degrees(Math.max(...turn) * spec.fps)).toBeLessThan(90)
  })

  it('turns evenly, which is what smooth looks like frame to frame', () => {
    // Change in the rate, not the rate: a fast pan is watchable, a pan that
    // changes speed under you is the thing that reads as rough.
    const change = turn.slice(1).map((v, i) => Math.abs(v - turn[i]!))
    expect(degrees(Math.max(...change))).toBeLessThan(1)
    expect(degrees(change.reduce((a, b) => a + b, 0) / change.length)).toBeLessThan(0.07)
  })
})

describe('the path the walk follows', () => {
  const square = [
    { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 1 }, { x: 2, y: 2 },
  ]

  it('resamples onto the same line at an even spacing', () => {
    const even = resample(square, 0.25)
    const lengths = arcLengths(even)
    const gaps = lengths.slice(1).map((v, i) => v - lengths[i]!)
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThan(1e-9)
    // Still the same route: it ends where it ended and is as long as it was.
    expect(even[even.length - 1]).toEqual(square[square.length - 1])
    expect(lengths[lengths.length - 1]).toBeCloseTo(4, 6)
  })

  it('relaxes a zig-zag straight, but not through anything', () => {
    const zigzag = Array.from({ length: 21 }, (_, i) => ({ x: i * 0.2, y: i % 2 === 0 ? 0 : 0.3 }))
    const free = relax(zigzag, () => Number.POSITIVE_INFINITY)
    const wobble = (path: readonly { x: number; y: number }[]): number =>
      path.slice(1, -1).reduce((worst, point, i) => {
        const previous = path[i]!
        const next = path[i + 2]!
        return Math.max(worst, Math.abs(point.y - (previous.y + next.y) / 2))
      }, 0)
    expect(wobble(free)).toBeLessThan(wobble(zigzag) / 10)
    // Ends are anchors, never moved.
    expect(free[0]).toEqual(zigzag[0])
    expect(free[free.length - 1]).toEqual(zigzag[zigzag.length - 1])

  })

  it('will not straighten a path through what it was routed around', () => {
    // Half a circle round a pillar. Relaxing wants the diameter, which runs
    // straight through the middle of it.
    const arc = Array.from({ length: 40 }, (_, i) => {
      const angle = (Math.PI * i) / 39
      return { x: Math.cos(angle), y: Math.sin(angle) }
    })
    // Set where relaxing would reach if nothing stopped it, so the constraint
    // is what keeps the path off it rather than the arc being short enough.
    const pillar = 0.98
    const held = relax(arc, (point) => Math.hypot(point.x, point.y) - pillar)
    expect(Math.min(...held.map((point) => Math.hypot(point.x, point.y)))).toBeGreaterThanOrEqual(pillar - 1e-9)
    const free = relax(arc, () => Number.POSITIVE_INFINITY)
    expect(Math.min(...free.map((point) => Math.hypot(point.x, point.y)))).toBeLessThan(pillar)
  })

  it('gives a bearing that turns a hairpin gradually rather than flipping', () => {
    // Out along y = 0 and straight back along y = 0.6: a doubling back.
    const there = Array.from({ length: 40 }, (_, i) => ({ x: i * 0.25, y: 0 }))
    const back = Array.from({ length: 40 }, (_, i) => ({ x: 9.75 - i * 0.25, y: 0.6 }))
    const hairpin = [...there, ...back]
    const lengths = arcLengths(hairpin)
    const bearings = headings(hairpin, lengths, 4.5)
    const steps = bearings.slice(1).map((v, i) => Math.abs(v - bearings[i]!))
    // No step anywhere near the half turn the raw bearing makes at the apex.
    expect(degrees(Math.max(...steps))).toBeLessThan(20)
    // And it really does come all the way round, rather than smoothing it away.
    expect(degrees(Math.abs(bearings[bearings.length - 1]! - bearings[0]!))).toBeGreaterThan(150)
  })
})
