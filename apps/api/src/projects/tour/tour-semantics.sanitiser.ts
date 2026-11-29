import type { RoomType, VenueAnalysis, VenueAnalysisRequest } from '@venue/shared'
import { ROOM_TYPES } from '@venue/shared'
import { isRecord } from '../../common/json'

/**
 * Checking what the model said about a plan against the plan it was asked
 * about.
 *
 * Hand-written rather than a schema library, like the decoration and scan
 * answers before it: the API validates model output this way throughout, and
 * the bounds worth enforcing here — an id that exists, a name that is a name, a
 * number between nought and one — are checks, not a type.
 *
 * Nothing is trusted. An id the plan does not have is a room the tour would try
 * to walk to and a camera pointed at nothing, so anything referring to one is
 * dropped and the caller's own answer stands in its place.
 */

const TYPES = new Set<string>(ROOM_TYPES)

export function sanitiseVenueAnalysis(raw: unknown, asked: VenueAnalysisRequest): VenueAnalysis | null {
  if (!isRecord(raw)) return null

  const roomIds = new Set(asked.rooms.map((room) => room.id))
  const openingIds = new Set(asked.openings.map((opening) => opening.id))
  const wallIds = new Set(asked.walls ?? [])

  const entranceRaw = raw['entranceOpeningId']
  const entranceOpeningId =
    typeof entranceRaw === 'string' && openingIds.has(entranceRaw) ? entranceRaw : null

  const orderRaw = raw['visitOrder']
  const visitOrder = Array.isArray(orderRaw)
    ? [...new Set(orderRaw.filter((id): id is string => typeof id === 'string' && roomIds.has(id)))]
    : []

  const roomsRaw = raw['rooms']
  const rooms = Array.isArray(roomsRaw)
    ? roomsRaw.flatMap((entry) => {
        if (!isRecord(entry)) return []
        const id = entry['id']
        if (typeof id !== 'string' || !roomIds.has(id)) return []
        const name = typeof entry['name'] === 'string' ? entry['name'].trim().slice(0, 40) : ''
        if (name === '') return []
        const type = entry['type']
        const importance = entry['importance']
        // A wall the plan does not have is a stage pointed at nothing, so an
        // id that is not on the list is no answer and geometry decides.
        const head = entry['headWallId']
        return [{
          id,
          name,
          type: typeof type === 'string' && TYPES.has(type) ? (type as RoomType) : ('other' as const),
          importance: typeof importance === 'number' && Number.isFinite(importance)
            ? Math.min(1, Math.max(0, importance))
            : 0.5,
          headWallId: typeof head === 'string' && wallIds.has(head) ? head : null,
        }]
      })
    : []

  // An answer that named nothing and ordered nothing is not an answer.
  if (rooms.length === 0 && visitOrder.length === 0 && entranceOpeningId === null) return null
  return { planHash: asked.planHash, entranceOpeningId, rooms, visitOrder, fromModel: true }
}
