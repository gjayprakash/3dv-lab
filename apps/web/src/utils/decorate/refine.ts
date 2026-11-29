import type { DecorationPlan, Zone, ZoneType } from '@venue/shared'
import { MAX_PLAN_ZONES, withoutBlack } from '@venue/shared'

/**
 * Folds the model's answer into the plan already dressing the room.
 *
 * "Decorate with AI" is a refinement, never a replacement: the preset the user
 * chose is the floor the result can never fall below. So every base zone
 * survives with its type and pieces; from the model it takes only colours,
 * light, and a companion or centrepiece the base did not have. Zones the
 * model adds are kept as layers — more garlands, another run of drapes, a
 * candelabra in a corner — and a structural zone is added only where the base
 * has none of that kind, so a second table grid never doubles the tables.
 *
 * Singleton zones — the stage, the rows, the dance floor — match by type,
 * because there is one of each and the model may have chosen another piece
 * for it. Repeatable zones — perimeter, ceiling, accent — match by piece, so a
 * model's run of candelabra does not recolour the base's garlands.
 *
 * All of it is per room. There is one stage in the hall and another in the
 * room next door, and a model's colours for one must not be applied to the
 * other; nor may a refinement refuse the dining room its tables because the
 * hall already has some.
 */

const REPEATABLE: ReadonlySet<ZoneType> = new Set<ZoneType>(['perimeter', 'ceilingGrid', 'accent'])

export interface RefineOptions {
  /** The couple asked for black by name; the no-black gate stands down. */
  readonly keepBlack?: boolean
}

/** Which room a zone is for; absent has always meant the main one. */
const roomOf = (zone: Zone): string => (zone.room === undefined || zone.room === '' ? 'main' : zone.room)

export function refinePlan(base: DecorationPlan, model: DecorationPlan, options: RefineOptions = {}): DecorationPlan {
  const pool = [...model.zones]
  const take = (predicate: (zone: Zone) => boolean): Zone | undefined => {
    const index = pool.findIndex(predicate)
    return index < 0 ? undefined : pool.splice(index, 1)[0]
  }

  const zones: Zone[] = base.zones.map((zone) => {
    const room = roomOf(zone)
    const match = REPEATABLE.has(zone.type)
      ? take((candidate) => candidate.type === zone.type && candidate.decorId === zone.decorId && roomOf(candidate) === room)
      : take((candidate) => candidate.type === zone.type && roomOf(candidate) === room)
    if (!match) return zone
    return {
      // `zone` first and last: the base's room is the base's, whatever room
      // the model put its answer in.
      ...zone,
      colors: match.colors,
      lightIntensity: match.lightIntensity ?? zone.lightIntensity,
      companionDecorId: zone.companionDecorId ?? match.companionDecorId,
      centerpieceDecorId: zone.centerpieceDecorId ?? match.centerpieceDecorId,
    }
  })

  // A structural zone is added only where that *room* has none of its kind.
  const present = new Set(base.zones.map((zone) => `${roomOf(zone)}:${zone.type}`))
  for (const extra of pool) {
    if (zones.length >= MAX_PLAN_ZONES) break
    const key = `${roomOf(extra)}:${extra.type}`
    if (!REPEATABLE.has(extra.type) && present.has(key)) continue
    zones.push(extra)
    present.add(key)
  }

  return withoutBlack(
    {
      styleName: model.styleName,
      rationale: model.rationale,
      // The head of the room does not move under a refinement.
      focalWall: base.focalWall,
      surfaces: model.surfaces,
      zones,
    },
    options.keepBlack ?? false,
  )
}
