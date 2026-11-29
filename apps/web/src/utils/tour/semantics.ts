import type { VenueAnalysis, VenueRoom } from '@venue/shared'
import type { PlanGeometry, TourOpening, TourRoom } from './geometry'

/**
 * Who the rooms are and which way round to see them.
 *
 * Two sources. A model answers well — it can tell a ceremony space from a
 * service corridor by what stands in it — but it is a network call that can be
 * slow, wrong, or absent, and a download must never wait on one. So the
 * geometric answer below is computed first and always, and anything the model
 * returns is merged over the top of it field by field, with references to rooms
 * or openings that do not exist thrown away.
 *
 * The result is that every path through this file produces a usable tour.
 */

/**
 * A short, stable fingerprint of the geometry the semantics describe.
 *
 * Content, not identity: two plans that place the same rooms and openings get
 * the same hash and share a cached answer, and nudging one wall invalidates it.
 * FNV-1a because this addresses a cache, not a secret, and a 32-bit hash of a
 * few hundred numbers collides about as often as never.
 */
export function planHashOf(geometry: PlanGeometry): string {
  const shape = [
    ...geometry.rooms.map((room) => `r${room.centre.x.toFixed(1)},${room.centre.y.toFixed(1)},${room.area.toFixed(0)}`),
    ...geometry.openings.map((o) => `o${o.at.x.toFixed(1)},${o.at.y.toFixed(1)},${o.width.toFixed(1)},${o.exterior ? 1 : 0}`),
  ].join('|')

  let hash = 0x811c9dc5
  for (let i = 0; i < shape.length; i += 1) {
    hash ^= shape.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

/**
 * The way in.
 *
 * The widest opening onto the outdoors: a front door is wider than a fire exit,
 * and both are wider than a gap left by a wall that failed to close. Null only
 * when the plan has no opening to the outside at all, which a caller has to
 * handle by starting inside.
 */
export function findEntrance(openings: readonly TourOpening[]): TourOpening | null {
  let best: TourOpening | null = null
  for (const opening of openings) {
    if (!opening.exterior) continue
    if (!best || opening.width > best.width) best = opening
  }
  return best
}


/**
 * The order a visitor would walk the rooms in.
 *
 * Nearest neighbour across the door graph from the room the entrance leads
 * into, so the walk goes through doorways instead of making sense only on a
 * map. When nothing unvisited is reachable — a plan whose halves never connect
 * — the closest room left is taken regardless, because showing half a building
 * is worse than a walk that crosses one wall in a plan that was drawn wrong.
 */
export function orderRooms(
  rooms: readonly TourRoom[],
  openings: readonly TourOpening[],
  startRoomId: string | null,
): string[] {
  if (rooms.length === 0) return []
  const byId = new Map(rooms.map((room) => [room.id, room]))
  const neighbours = new Map<string, string[]>()
  for (const opening of openings) {
    if (opening.exterior || opening.rooms.length < 2) continue
    const [a, b] = opening.rooms
    if (a === undefined || b === undefined) continue
    neighbours.set(a, [...(neighbours.get(a) ?? []), b])
    neighbours.set(b, [...(neighbours.get(b) ?? []), a])
  }

  const first = startRoomId !== null && byId.has(startRoomId) ? startRoomId : (rooms[0]?.id ?? '')
  const order = [first]
  const seen = new Set(order)

  const span = (from: string, to: string): number => {
    const a = byId.get(from)
    const b = byId.get(to)
    return a && b ? Math.hypot(a.centre.x - b.centre.x, a.centre.y - b.centre.y) : Infinity
  }

  while (seen.size < rooms.length) {
    let pick: string | null = null
    let shortest = Infinity
    // Reachable through a door from anywhere already visited.
    for (const from of order) {
      for (const to of neighbours.get(from) ?? []) {
        if (seen.has(to) || !byId.has(to)) continue
        const d = span(from, to)
        if (d < shortest) { shortest = d; pick = to }
      }
    }
    if (pick === null) {
      const here = order[order.length - 1] ?? first
      for (const room of rooms) {
        if (seen.has(room.id)) continue
        const d = span(here, room.id)
        if (d < shortest) { shortest = d; pick = room.id }
      }
    }
    if (pick === null) break
    order.push(pick)
    seen.add(pick)
  }
  return order
}

/** Generic but not meaningless: the biggest room is the main one, and order follows the walk. */
function describe(rooms: readonly TourRoom[], order: readonly string[]): VenueRoom[] {
  const largest = rooms.reduce<TourRoom | null>((big, room) => (!big || room.area > big.area ? room : big), null)
  return order.flatMap((id, index) => {
    const room = rooms.find((candidate) => candidate.id === id)
    if (!room) return []
    return [{
      id,
      name: room.id === largest?.id ? 'Main room' : `Room ${index + 1}`,
      type: room.id === largest?.id ? ('reception' as const) : ('other' as const),
      importance: room.id === largest?.id ? 1 : 0.5,
      // Geometry has no opinion about which wall a room faces.
      headWallId: null,
    }]
  })
}

/** Everything the plan can answer about itself, with no model involved. */
export function deriveSemantics(geometry: PlanGeometry): VenueAnalysis {
  const entrance = findEntrance(geometry.openings)
  const startRoom = entrance?.rooms[0] ?? null
  const visitOrder = orderRooms(geometry.rooms, geometry.openings, startRoom)
  return {
    planHash: planHashOf(geometry),
    entranceOpeningId: entrance?.id ?? null,
    rooms: describe(geometry.rooms, visitOrder),
    visitOrder,
    fromModel: false,
  }
}

/**
 * The model's answer, checked against the plan it was asked about.
 *
 * Merged rather than trusted. A name is harmless and taken as given; an id is
 * not, so anything naming a room or opening the plan does not have is dropped,
 * and any room the model forgot is appended in the order the geometry would
 * have walked it. A model that returns nothing usable leaves the fallback
 * exactly as it was.
 */
export function mergeSemantics(geometry: PlanGeometry, answer: VenueAnalysis | null): VenueAnalysis {
  const fallback = deriveSemantics(geometry)
  if (!answer) return fallback

  const roomIds = new Set(geometry.rooms.map((room) => room.id))
  const openingIds = new Set(geometry.openings.map((opening) => opening.id))

  const entranceId =
    answer.entranceOpeningId !== null && openingIds.has(answer.entranceOpeningId)
      ? answer.entranceOpeningId
      : fallback.entranceOpeningId

  const ordered = answer.visitOrder.filter((id) => roomIds.has(id))
  const complete = [...new Set(ordered)]
  for (const id of fallback.visitOrder) if (!complete.includes(id)) complete.push(id)
  const visitOrder = complete.length > 0 ? complete : fallback.visitOrder

  const named = new Map(answer.rooms.filter((room) => roomIds.has(room.id)).map((room) => [room.id, room]))
  const rooms = visitOrder.flatMap((id) => {
    const fromModel = named.get(id)
    if (fromModel) {
      return [{
        id,
        name: fromModel.name.trim().slice(0, 40) || `Room ${visitOrder.indexOf(id) + 1}`,
        type: fromModel.type,
        importance: Math.min(1, Math.max(0, fromModel.importance)),
        headWallId: fromModel.headWallId ?? null,
      }]
    }
    const derived = fallback.rooms.find((room) => room.id === id)
    return derived ? [derived] : []
  })

  return { planHash: fallback.planHash, entranceOpeningId: entranceId, rooms, visitOrder, fromModel: named.size > 0 }
}
