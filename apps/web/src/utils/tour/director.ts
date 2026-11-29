import type { TourSemantics } from '@venue/shared'
import type { Point2D, Vector3Tuple } from '../../types'
import type { PlanBounds } from '../wallGeometry'
import type { PlanGeometry } from './geometry'
import {
  arcLengths, densify, headingAt, headings, pointAt, pushClear, relax, resample, slackAt, smoothPath,
  type Obstacle,
} from './path'
import type { Keyframe, Shot, TourSpec } from './types'

/**
 * The tour, decided.
 *
 * Pure: the same plan always produces the same spec, which is why it can be
 * held still by a snapshot test. It knows nothing about three, React or how a
 * frame gets drawn — it decides where the camera goes and how long it takes,
 * and hands that over as data.
 *
 * All of it on foot, at head height. The camera starts outside the front door
 * — whichever opening the model judged that to be — walks in, and goes room by
 * room through the doorways. There is no shot of the plan from above: a
 * walkthrough is for seeing the place the way someone standing in it would, and
 * a floor plan is already the view from above.
 */

export const TOUR_FPS = 30
/** 16:9, because that is what the file is, whatever shape the editor happens to be. */
export const TOUR_ASPECT = 16 / 9
/** Narrower up high, where the whole plan has to fit; a normal lens at head height. */
/**
 * Field of view on the ground.
 *
 * A normal lens rather than a wide one. Wide angle takes in more of a room, but
 * it does so by exaggerating whatever is nearest — a chair at arm's length
 * looms over the frame and the whole venue reads as oversized. Fifty-two
 * degrees is roughly what the eye picks out, and things come out the size they
 * are.
 */
const WALK_FOV = 52
/**
 * Walking pace in metres a second.
 *
 * An unhurried indoor walk, not a purposeful one. A tour is looked at rather
 * than travelled, and the same footage at a brisk pace reads as rushed however
 * smooth the line it follows.
 */
export const WALK_SPEED = 1.1
/** Eye level as a share of wall height, and the human bounds it is held inside. */
const EYE_FRACTION = 0.58
const EYE_MIN = 1.55
const EYE_MAX = 1.65
/** Nothing on the route comes nearer a wall than this. */
export const CLEARANCE = 0.4
/**
 * And nothing comes nearer a piece of furniture than this while walking.
 *
 * Wider than the wall margin, because the failure is different: a camera that
 * squeezes between two tables spends the shot with a tablecloth filling half
 * the frame. Walking the aisles instead reads as someone being shown round.
 */
const FURNITURE_CLEARANCE = 1.1
/**
 * The margin that is not negotiable.
 *
 * The comfortable one cannot always be had: a banqueting hall's aisles are
 * narrower than two tables' worth of elbow room, so pushing off one table
 * pushes towards the next and the solver settles for what it can get — which
 * measured six centimetres *inside* a table edge. This second, much easier
 * pass runs afterwards and only touches the points that are still too close,
 * so the comfortable margin is kept wherever it was achievable and nothing
 * anywhere ends up inside anything.
 */
const FURNITURE_MINIMUM = 0.3
/** And this much when standing still to look, so nothing is in the viewer's face. */
const VIEWING_CLEARANCE = 2
/** Distance between path samples, and so between walk keyframes. */
const SAMPLE_STEP = 0.35
/**
 * The stride, in metres of rise and fall, and how far apart the footfalls are.
 *
 * Long and shallow. The bob is baked per sample, so a short wavelength lands
 * only a handful of samples on each rise and the curve aliases into a judder
 * instead of reading as a stride.
 */
const BOB_HEIGHT = 0.014
const BOB_WAVELENGTH = 1.6
/** How far ahead the walker looks. */
const LOOK_AHEAD = 3
/**
 * How many metres of path ahead their bearing is averaged over.
 *
 * Wider than the look-ahead on purpose. The two are different questions — how
 * far off to put the thing being looked at, and how much of the route to take
 * account of in deciding where that is — and a corner is taken more evenly the
 * more of it is in view when the turn starts.
 */
const HEADING_WINDOW = 4.5
/**
 * How much of a leg is spent turning to or from what a stop is there to show.
 *
 * Without it the head cuts: a walk ends looking along the path and the stop
 * that follows it looks at the furniture, from the same spot in the same
 * instant. Turning over the last couple of metres is both smooth and how it
 * happens — you are already looking at a thing before you stop in front of it.
 */
const TURN_DISTANCE = 2.5
/**
 * How fast the view may swing, in radians a second.
 *
 * The other thing that sets the pace. Stops face what they are there to show,
 * which is often off to one side, and doorways turn the route through a right
 * angle — at a walking pace either of those is a whip pan, so where the view
 * has to come round a long way the feet wait for it.
 */
const TURN_RATE = 0.8
/**
 * The furthest off the path a stop will look.
 *
 * A subject the walk has already gone past would be looked at over a shoulder,
 * and getting the head round there and back inside one leg is a whip pan
 * whatever pace the feet keep. It is not how anyone walks a room either: you
 * look at a thing as you come up to it. Past this the head stops turning and
 * the sweep the stop makes does the rest.
 */
const MAX_STOP_TURN = (100 * Math.PI) / 180
/** How far apart the keyframes of a walk are, in metres along the floor. */
const KEY_STEP = 0.05
/** Over how many metres a change of pace is spread. */
/** And of a turn on the spot, in radians of swing. */
const KEY_TURN = (1 * Math.PI) / 180

/** How far outside the building the tour begins, and the step it looks for that in. */
const STAND_OFF = 5
const STAND_OFF_STEP = 0.2
const APPROACH = 3.5
const LOOK_SECONDS = 3.2
const OUTRO = 3
/**
 * How many rooms a tour stops in, at most.
 *
 * High enough that no real plan reaches it — a tour is meant to show the whole
 * venue, and a bigger venue earns a longer film. The bound exists only so a
 * plan that confuses the room finder cannot produce an hour of footage.
 */
const MAX_STOPS = 16
/** How far back from what it came to see the camera stands. */
const VIEWING_DISTANCE = 4.5
/**
 * Floor area that earns a room another vantage point.
 *
 * A ballroom is not one view. Standing in the middle of twelve hundred square
 * metres and turning round shows a lot of distant furniture and very little
 * sense of the place; walking between a few points in it is what a person being
 * shown round would actually do. Small rooms are one stop, as they should be.
 */
const AREA_PER_STOP = 320
const MAX_STOPS_PER_ROOM = 4

export interface DirectorInput {
  readonly geometry: PlanGeometry
  readonly bounds: PlanBounds
  readonly semantics: TourSemantics
  /** Furniture footprints, in plan space. */
  readonly obstacles: readonly Obstacle[]
  /** True when the viewer has asked for less motion; removes the stride. */
  readonly reducedMotion: boolean
}

export const EMPTY_SPEC: TourSpec = { fps: TOUR_FPS, totalDuration: 0, shots: [], bobHeight: 0 }

/** Eye level for this plan, taken from its walls rather than written down. */
export function eyeHeightFor(wallHeight: number): number {
  if (!Number.isFinite(wallHeight) || wallHeight <= 0) return EYE_MIN
  return Math.min(EYE_MAX, Math.max(EYE_MIN, wallHeight * EYE_FRACTION))
}

/** Plan space to world: x as drawn, z is the negated y. */
/**
 * Nought to one, leaving and arriving at rest — a turn of the head, not a flick.
 *
 * The quintic, not the usual cubic: the cubic arrives with its acceleration
 * still changing, which is a small kick at each end of every turn, and there
 * are two of those per stop.
 */
function smoothstep(t: number): number {
  const c = Math.min(1, Math.max(0, t))
  return c * c * c * (c * (c * 6 - 15) + 10)
}

function world(point: Point2D, y: number): Vector3Tuple {
  return [point.x, y, -point.y]
}

function only(pose: { position: Vector3Tuple; target: Vector3Tuple; fov: number }, at: number): Keyframe {
  return { at, ...pose }
}


export function buildTourSpec(input: DirectorInput): TourSpec {
  const { geometry, bounds, semantics, obstacles, reducedMotion } = input
  if (geometry.rooms.length === 0) return EMPTY_SPEC

  const eye = eyeHeightFor(bounds.height)
  const bob = reducedMotion ? 0 : BOB_HEIGHT
  const shots: Shot[] = []

  // ---- The route.
  const entrance = geometry.openings.find((opening) => opening.id === semantics.entranceOpeningId)
  const byId = new Map(geometry.rooms.map((room) => [room.id, room]))
  const order = semantics.visitOrder.filter((id) => byId.has(id))
  const firstRoom = byId.get(order[0] ?? '') ?? geometry.rooms[0]
  if (!firstRoom) return EMPTY_SPEC

  /**
   * What is standing in each room.
   *
   * A room with furniture in it is a room worth showing; an empty one is a
   * corridor, a lobby or a cupboard, and the earlier version of this walked
   * into them and stopped to look at a blank corner. Where the furniture is
   * also says where to stand and what to face — the middle of a fifty-metre
   * hall is the emptiest part of it, which is exactly the wrong place to stop.
   */
  const contents = new Map<string, Point2D[]>()
  for (const obstacle of obstacles) {
    const room = geometry.roomAt(obstacle.at)
    if (room) contents.set(room, [...(contents.get(room) ?? []), obstacle.at])
  }
  /**
   * Where to stand in a room, and what to face from there.
   *
   * One place in a small room; a few in a big one, spread along whichever way
   * it runs longest so the walk crosses it rather than pivoting in the middle.
   * Each looks at the furniture nearest it, which is what gives a shot a
   * foreground and stops a ballroom reading as an empty field.
   */
  const viewpointsIn = (room: { centre: Point2D; area: number }, things: readonly Point2D[]): { standing: Point2D; facing: Point2D | null }[] => {
    const wanted = Math.max(1, Math.min(MAX_STOPS_PER_ROOM, Math.round(room.area / AREA_PER_STOP)))
    if (things.length === 0) return [{ standing: room.centre, facing: null }]

    const backOff = (from: Point2D, towards: Point2D): Point2D => {
      const dx = from.x - towards.x
      const dy = from.y - towards.y
      const away = Math.hypot(dx, dy)
      if (away < 0.5) return towards
      return {
        x: towards.x + (dx / away) * Math.min(VIEWING_DISTANCE, away),
        y: towards.y + (dy / away) * Math.min(VIEWING_DISTANCE, away),
      }
    }
    if (wanted === 1) {
      const middle = middleOf(things)
      return [{ standing: backOff(room.centre, middle), facing: middle }]
    }

    // Split along the longer axis of what is in the room, so the bands run
    // across it rather than slicing a thin room lengthwise.
    const xs = things.map((t) => t.x)
    const ys = things.map((t) => t.y)
    const wide = Math.max(...xs) - Math.min(...xs) >= Math.max(...ys) - Math.min(...ys)
    const sorted = [...things].sort((a, b) => (wide ? a.x - b.x : a.y - b.y))

    const out: { standing: Point2D; facing: Point2D | null }[] = []
    for (let band = 0; band < wanted; band += 1) {
      const slice = sorted.slice(
        Math.floor((sorted.length * band) / wanted),
        Math.floor((sorted.length * (band + 1)) / wanted),
      )
      if (slice.length === 0) continue
      const middle = middleOf(slice)
      out.push({ standing: backOff(room.centre, middle), facing: middle })
    }
    return out.length > 0 ? out : [{ standing: room.centre, facing: null }]
  }

  const middleOf = (points: readonly Point2D[]): Point2D => ({
    x: points.reduce((sum, point) => sum + point.x, 0) / points.length,
    y: points.reduce((sum, point) => sum + point.y, 0) / points.length,
  })

  // Every room in the plan, in the order the model put them in. Not only the
  // ones with a doorway drawn to them: plenty of plans have no doorways at all,
  // and a tour of one room out of eleven is not a tour of the venue. Where the
  // cells join up the route goes the way a walker would; where they do not it
  // goes straight, which on a plan whose doors were never drawn is the only
  // honest reading of what the drawing means.
  const chosen = order.slice(0, MAX_STOPS)

  /**
   * Where the tour stands before it goes in, and what it walks through to do it.
   *
   * Out in the open looking back at the way in. Starting on the threshold, or
   * worse in the middle of the first room, gives a walkthrough no arrival —
   * there is nothing to establish that this is a building being entered.
   */
  const arrival = ((): { outside: Point2D; through: Point2D } | null => {
    const found = entrance ?? geometry.openings.find((opening) => opening.exterior)
    // Nothing recognised as a door. Every plan still has a shortest way out,
    // and on one drawn as a closed outline that is where its wall is thinnest.
    if (!found) return geometry.wayOut(firstRoom.centre)
    const dx = found.at.x - firstRoom.centre.x
    const dy = found.at.y - firstRoom.centre.y
    const away = Math.hypot(dx, dy) || 1
    let outside = found.at
    for (let step = STAND_OFF_STEP; step <= STAND_OFF; step += STAND_OFF_STEP) {
      const candidate = { x: found.at.x + (dx / away) * step, y: found.at.y + (dy / away) * step }
      if (!geometry.isOutside(candidate)) break
      outside = candidate
    }
    // The opening was read inside out, so the far side is the outside.
    if (outside === found.at) return geometry.wayOut(found.at) ?? geometry.wayOut(firstRoom.centre)
    return { outside, through: found.at }
  })()

  const waypoints: Point2D[] = []
  if (arrival) waypoints.push(arrival.outside, arrival.through)

  let previous: Point2D | null = arrival?.through ?? null
  const stops: { room: string; index: number; facing: Point2D | null }[] = []
  for (const id of chosen) {
    const room = byId.get(id)
    if (!room) continue

    // Stand among what is in the room rather than in the empty middle of it,
    // a few metres back so the things are in front of the camera and not
    // inside it.
    for (const view of viewpointsIn(room, contents.get(id) ?? [])) {
      // Stood back far enough that the room is in front of the camera rather
      // than pressed against it.
      const standing = geometry.isOutside(view.standing)
        ? view.standing
        : pushClear(view.standing, geometry.clearanceAt, obstacles, CLEARANCE, VIEWING_CLEARANCE)
      // The way there, through whatever the plan actually leaves open. Null
      // means nothing joins the two, and the straight line is all there is.
      if (previous) waypoints.push(...(geometry.routeThrough(previous, standing) ?? []))
      waypoints.push(standing)
      stops.push({ room: id, index: waypoints.length - 1, facing: view.facing })
      previous = standing
    }
  }

  // Smoothed, then measured: a curve through a doorway cuts the corner into the
  // jamb, so every sample is pushed back out afterwards rather than trusted.
  const clear = (point: Point2D): Point2D =>
    // Outside the building there is nothing to keep clear of.
    geometry.isOutside(point)
      ? point
      : pushClear(point, geometry.clearanceAt, obstacles, CLEARANCE, FURNITURE_CLEARANCE)
  const atLeast = (point: Point2D): Point2D =>
    geometry.isOutside(point)
      ? point
      : pushClear(point, geometry.clearanceAt, obstacles, CLEARANCE, FURNITURE_MINIMUM)

  // Densified after *each* push, not once at the end. The camera walks the
  // straight line between samples, so moving two neighbours apart — which is
  // exactly what pushing them off opposite sides of a table does — leaves a
  // chord that cuts through the thing they were pushed off. Refilling the gap
  // each time, and finishing at a shorter step, keeps the line where the points
  // are.
  const comfortable = densify(smoothPath(waypoints, SAMPLE_STEP).map(clear), SAMPLE_STEP, clear)
  const walked = densify(comfortable.map(atLeast), SAMPLE_STEP / 2, atLeast)
  // Pushing is the last thing to touch each sample, and it touches each one
  // alone, so what comes out is clear but not straight. Relaxing against the
  // comfortable margin — not the bare minimum — takes the wobble out without
  // giving back any of the distance the walk is meant to keep.
  // Evenly spaced last of all: pushing and relaxing both leave the samples
  // bunched and gapped, and the bearing read off them is only as steady as
  // their spacing.
  const roomToSpare = (point: Point2D): number =>
    geometry.isOutside(point)
      ? Number.POSITIVE_INFINITY
      : slackAt(point, geometry.clearanceAt, obstacles, CLEARANCE, FURNITURE_CLEARANCE)
  const smoothed = resample(relax(walked, roomToSpare), SAMPLE_STEP / 2)
  const lengths = arcLengths(smoothed)

  const nearestAlong = (point: Point2D): number => {
    let at = 0
    let best = Infinity
    for (const [i, sample] of smoothed.entries()) {
      const d = Math.hypot(sample.x - point.x, sample.y - point.y)
      if (d < best) { best = d; at = lengths[i] ?? 0 }
    }
    return at
  }

  const bearings = headings(smoothed, lengths, HEADING_WINDOW)

  /**
   * How far the head is turned off the path to look at a subject, worked out
   * where the walker stands to look at it.
   *
   * An angle off the path, not a bearing and not a thing to look at. Keeping a
   * point in view while walking past it swings the head faster the closer it
   * passes, and it passes very close — the walk leaves from right in front of
   * it. And a bearing has to be reduced to the short way round every time it is
   * read, which flips sign the moment the subject is dead astern: the head
   * would take the turn one way, then the other, within a step. Measured once
   * and held, the turn goes the way it started.
   */
  const turnOffPath = (metres: number, subject: Point2D): number => {
    const here = pointAt(smoothed, lengths, metres)
    const along = headingAt(bearings, lengths, metres)
    const to = Math.atan2(subject.y - here.y, subject.x - here.x)
    return Math.atan2(Math.sin(to - along), Math.cos(to - along))
  }

  const groundPose = (
    metres: number,
    /** How far off the path to look, if anywhere but along it. */
    facing: number | null = null,
    /** How much of that turn has been made, nought to one. */
    blend = 1,
  ): { position: Vector3Tuple; target: Vector3Tuple; fov: number } => {
    const here = pointAt(smoothed, lengths, metres)
    const bearing = headingAt(bearings, lengths, metres) + (facing ?? 0) * blend
    // Always the same distance out. A camera reads only the direction of its
    // target, but the target's height is fixed, so a nearer one tips the view
    // further down — and a reach that changed as the head turned would tilt the
    // horizon while it did.
    const at = { x: here.x + Math.cos(bearing) * LOOK_AHEAD, y: here.y + Math.sin(bearing) * LOOK_AHEAD }
    return {
      position: world(here, eye + Math.sin((metres / BOB_WAVELENGTH) * Math.PI) * bob),
      // Slightly below eye level: a walker looks a little down, and a target at
      // exactly eye height puts the floor out of frame in a tall room.
      target: world(at, eye * 0.9),
      fov: WALK_FOV,
    }
  }

  // ---- In through the door, then room by room.
  const walkShot = (
    id: string,
    label: string,
    from: number,
    to: number,
    /** A floor on the length, for a leg that should not be over too quickly. */
    atLeastSeconds: number,
    kind: 'approach' | 'walk',
    /** How far off the path the stop behind looked, and how far the one ahead will. */
    depart: number | null,
    arrive: number | null,
  ): Shot => {
    const frames: Keyframe[] = []
    const span = to - from
    // Half the leg at most, so on a short hop the turn away and the turn back
    // meet in the middle instead of fighting over the same metres.
    const turn = Math.min(TURN_DISTANCE, span / 2)
    const turning = (metres: number): { look: number | null; blend: number } => {
      if (depart !== null && turn > 0 && metres < from + turn) {
        return { look: depart, blend: smoothstep(1 - (metres - from) / turn) }
      }
      if (arrive !== null && turn > 0 && metres > to - turn) {
        return { look: arrive, blend: smoothstep((metres - (to - turn)) / turn) }
      }
      return { look: null, blend: 0 }
    }

    // Sampled evenly along the floor, and far more finely than a footstep. The
    // player runs straight lines between keyframes, so however smooth the
    // bearing behind them is, what is shown turns in the steps they are spaced
    // at.
    const steps = Math.max(2, Math.ceil(span / KEY_STEP))
    const poses: { position: Vector3Tuple; target: Vector3Tuple; fov: number }[] = []
    const facings: number[] = []
    for (let i = 0; i <= steps; i += 1) {
      const metres = from + (span * i) / steps
      const { look, blend } = turning(metres)
      poses.push(groundPose(metres, look, blend))
      facings.push(headingAt(bearings, lengths, metres) + (look ?? 0) * blend)
    }

    // Spaced out in time rather than along the floor. Walking is the slower of
    // two things — putting one foot in front of the other, and coming round to
    // face where the next one goes — and which of them is in charge changes
    // along the leg. Held to an even pace the whole way, a corner arrives at
    // the same speed as the straight before it and the view snaps round it; the
    // real thing slows into the turn and picks the pace back up out of it.
    const stride = span / steps
    const clock: number[] = [0]
    for (let i = 1; i <= steps; i += 1) {
      const swing = Math.abs((facings[i] ?? 0) - (facings[i - 1] ?? 0))
      const pacing = stride / WALK_SPEED
      const turning = swing / TURN_RATE
      // The slower of the two, rounded off where they cross rather than taken
      // as a plain maximum. Which one is in charge changes at a stroke, and on
      // a plain maximum the walk arrives at a corner at full pace and drops to
      // the turning rate between one keyframe and the next.
      clock.push((clock[i - 1] ?? 0) + (pacing ** 6 + turning ** 6) ** (1 / 6))
    }
    const taken = clock[steps] ?? 0
    const seconds = Math.max(taken, atLeastSeconds, 0.6)
    for (const [i, pose] of poses.entries()) frames.push(only(pose, taken > 0 ? (clock[i] ?? 0) / taken : 0))
    return { id, kind, label, seconds, easing: 'inOut', keyframes: frames }
  }

  /**
   * Turning on the spot, for when the next thing to look at is where the walker
   * already stands.
   *
   * Two stops can land close enough together that there is no walking between
   * them — a room wide enough to be worth two vantage points is often only
   * worth one standing place. Without this the view has nowhere to make the
   * turn and simply cuts, which is the one thing in a walkthrough that never
   * passes as a walk.
   */
  const turnShot = (id: string, label: string, at: number, from: number, to: number): Shot => {
    const swing = Math.abs(to - from)
    const steps = Math.max(2, Math.ceil(swing / KEY_TURN))
    const frames: Keyframe[] = []
    for (let i = 0; i <= steps; i += 1) {
      const u = i / steps
      frames.push(only(groundPose(at, from + (to - from) * smoothstep(u)), u))
    }
    // Shaped in the keyframes, so the shot itself runs at an even rate rather
    // than easing what is already eased.
    return { id, kind: 'look', label, seconds: Math.max(swing / TURN_RATE, 0.8), easing: 'linear', keyframes: frames }
  }

  let cursor = 0
  // Held on from one stop to the next, so a walk can turn out of the way the
  // stop behind it was facing before it turns into the way the next one is.
  let departing: number | null = null
  for (const [i, stop] of stops.entries()) {
    const room = semantics.rooms.find((entry) => entry.id === stop.room)
    const name = room?.name ?? `Room ${i + 1}`
    const at = Math.max(cursor, nearestAlong(waypoints[stop.index] ?? firstRoom.centre))
    const arriving = stop.facing
      ? Math.max(-MAX_STOP_TURN, Math.min(MAX_STOP_TURN, turnOffPath(at, stop.facing)))
      : null
    const travel = at - cursor
    if (travel > 0.05) {
      shots.push(
        walkShot(
          i === 0 ? 'approach' : `walk-${i}`,
          i === 0 ? 'Coming in' : name,
          cursor,
          at,
          i === 0 ? APPROACH : 0,
          i === 0 ? 'approach' : 'walk',
          departing,
          arriving,
        ),
      )
    } else if (Math.abs((arriving ?? 0) - (departing ?? 0)) > 0.02) {
      shots.push(turnShot(`turn-${i}`, name, at, departing ?? 0, arriving ?? 0))
    }
    const still = groundPose(at, arriving)
    shots.push({
      id: `look-${i}`,
      kind: 'look',
      label: name,
      // A room the model thought mattered is held a little longer.
      seconds: LOOK_SECONDS * (0.85 + (room?.importance ?? 0.5) * 0.4),
      easing: 'inOut',
      keyframes: [only(still, 0), only(still, 1)],
      // A drift of the head, not a pan. The frame is fifty-odd degrees wide, so
      // twenty either side still takes in most of a room, and anything more at
      // a watchable rate would have to hold the stop for ten seconds.
      yawSweep: Math.PI / 9,
    })
    cursor = at
    departing = arriving
  }

  // ---- One last look round, so the film has an ending rather than a stop.
  // On the spot and at head height like everything before it: a lift up and out
  // would be the one aerial in a tour that is meant to stay on its feet.
  shots.push({
    id: 'outro',
    kind: 'outro',
    label: 'The venue',
    seconds: OUTRO,
    easing: 'inOut',
    keyframes: [only(groundPose(cursor, departing), 0), only(groundPose(cursor, departing), 1)],
    yawSweep: Math.PI / 7,
  })

  return {
    fps: TOUR_FPS,
    totalDuration: shots.reduce((sum, shot) => sum + shot.seconds, 0),
    shots,
    bobHeight: bob,
  }
}
