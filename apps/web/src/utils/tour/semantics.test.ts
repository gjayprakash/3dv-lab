import { describe, expect, it } from 'vitest'
import type { TourSemantics } from '@venue/shared'
import { buildPlanGeometry } from './geometry'
import { deriveSemantics, findEntrance, mergeSemantics, orderRooms, planHashOf } from './semantics'
import { FOUR_ROOM_BOUNDS, FOUR_ROOM_PLAN, ONE_ROOM_BOUNDS, ONE_ROOM_PLAN, SEALED_PLAN } from './fixtures'

const four = buildPlanGeometry(FOUR_ROOM_PLAN, FOUR_ROOM_BOUNDS)

describe('planHashOf', () => {
  it('is the same for the same plan, so an unchanged one is not asked about twice', () => {
    expect(planHashOf(four)).toBe(planHashOf(buildPlanGeometry(FOUR_ROOM_PLAN, FOUR_ROOM_BOUNDS)))
    expect(planHashOf(four)).toMatch(/^[0-9a-f]{8}$/)
  })

  it('changes when the plan does, so a stale answer is not reused', () => {
    const moved = buildPlanGeometry(
      FOUR_ROOM_PLAN.map((path) =>
        path.id === 'cross-v-a' ? { ...path, points: path.points.map((p) => ({ x: p.x + 3, y: p.y })) } : path,
      ),
      FOUR_ROOM_BOUNDS,
    )
    expect(planHashOf(moved)).not.toBe(planHashOf(four))
  })

  it('has an answer for a plan with nothing in it', () => {
    expect(planHashOf(buildPlanGeometry([], FOUR_ROOM_BOUNDS))).toMatch(/^[0-9a-f]{8}$/)
  })
})

describe('findEntrance', () => {
  it('takes the widest way in from outside', () => {
    const openings = [
      { id: 'a', rooms: ['room-0'], at: { x: 0, y: 0 }, width: 0.8, exterior: true },
      { id: 'b', rooms: ['room-0'], at: { x: 4, y: 0 }, width: 2.2, exterior: true },
      { id: 'c', rooms: ['room-0', 'room-1'], at: { x: 2, y: 0 }, width: 9, exterior: false },
    ]
    // The widest overall is an internal one; the front door is the widest that leads outside.
    expect(findEntrance(openings)?.id).toBe('b')
  })

  it('has no answer when nothing opens to the outside', () => {
    const sealed = buildPlanGeometry(SEALED_PLAN, ONE_ROOM_BOUNDS)
    expect(findEntrance(sealed.openings)).toBeNull()
    expect(deriveSemantics(sealed).entranceOpeningId).toBeNull()
    // And still a usable tour of the room it did find.
    expect(deriveSemantics(sealed).visitOrder).toHaveLength(1)
  })
})

describe('orderRooms', () => {
  it('starts where the entrance leads and visits every room once', () => {
    const entrance = findEntrance(four.openings)
    const order = orderRooms(four.rooms, four.openings, entrance?.rooms[0] ?? null)
    expect(order).toHaveLength(four.rooms.length)
    expect(new Set(order).size).toBe(order.length)
    expect(order[0]).toBe(entrance?.rooms[0])
  })

  it('reaches a room no door connects rather than leaving it out', () => {
    const rooms = [
      { id: 'a', centre: { x: 0, y: 0 }, clearance: 2, area: 20 },
      { id: 'b', centre: { x: 6, y: 0 }, clearance: 2, area: 20 },
      { id: 'island', centre: { x: 60, y: 0 }, clearance: 2, area: 20 },
    ]
    const doors = [{ id: 'd', rooms: ['a', 'b'], at: { x: 3, y: 0 }, width: 0.9, exterior: false }]
    const order = orderRooms(rooms, doors, 'a')
    expect(order).toEqual(['a', 'b', 'island'])
  })

  it('has nothing to order in an empty plan', () => {
    expect(orderRooms([], [], null)).toEqual([])
  })
})

describe('deriveSemantics', () => {
  it('describes every room it walks, largest one named as the main room', () => {
    const semantics = deriveSemantics(four)
    expect(semantics.fromModel).toBe(false)
    expect(semantics.rooms.map((room) => room.id)).toEqual(semantics.visitOrder)
    expect(semantics.rooms.filter((room) => room.name === 'Main room')).toHaveLength(1)
  })
})

describe('mergeSemantics', () => {
  const answer = (over: Partial<TourSemantics> = {}): TourSemantics => ({
    planHash: 'test',
    entranceOpeningId: four.openings.find((o) => o.exterior)?.id ?? null,
    rooms: four.rooms.map((room, index) => ({
      id: room.id, name: `Named ${index}`, type: 'reception' as const, importance: 0.9, headWallId: null,
    })),
    visitOrder: [...four.rooms].map((room) => room.id).reverse(),
    fromModel: true,
    ...over,
  })

  it('takes the model at its word when the plan agrees', () => {
    const merged = mergeSemantics(four, answer())
    expect(merged.fromModel).toBe(true)
    expect(merged.visitOrder).toEqual([...four.rooms].map((r) => r.id).reverse())
    expect(merged.rooms[0]?.name).toMatch(/^Named /)
  })

  it('throws away ids the plan does not have', () => {
    const merged = mergeSemantics(four, answer({
      entranceOpeningId: 'opening-does-not-exist',
      visitOrder: ['room-0', 'ghost-room', 'room-1'],
    }))
    expect(merged.entranceOpeningId).toBe(deriveSemantics(four).entranceOpeningId)
    expect(merged.visitOrder).not.toContain('ghost-room')
    // And the rooms the model forgot are still walked.
    expect(merged.visitOrder).toHaveLength(four.rooms.length)
  })

  it('falls back whole when there is no answer', () => {
    const merged = mergeSemantics(four, null)
    expect(merged).toEqual(deriveSemantics(four))
    expect(merged.fromModel).toBe(false)
  })

  it('clamps an importance the model made up', () => {
    const merged = mergeSemantics(four, answer({
      rooms: four.rooms.map((room) => ({ id: room.id, name: 'x', type: 'other' as const, importance: 40, headWallId: null })),
    }))
    for (const room of merged.rooms) expect(room.importance).toBeLessThanOrEqual(1)
  })

  it('works on a plan with one room', () => {
    const one = buildPlanGeometry(ONE_ROOM_PLAN, ONE_ROOM_BOUNDS)
    expect(mergeSemantics(one, null).visitOrder).toHaveLength(1)
  })
})
