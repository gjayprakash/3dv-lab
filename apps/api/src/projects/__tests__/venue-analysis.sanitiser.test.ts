import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { VenueAnalysisRequest } from '@venue/shared'
import { sanitiseVenueAnalysis } from '../tour/tour-semantics.sanitiser'

/**
 * Nothing a model says about a plan reaches the render path unchecked. An id
 * it invented is a camera pointed at nothing and a stage facing a wall that
 * does not exist, so every reference is looked up in the plan that was asked
 * about and dropped when it is not there.
 */
const asked: VenueAnalysisRequest = {
  planHash: 'hash-1',
  rooms: [
    { id: 'room-0', centre: [0, 0], area: 200, furniture: [] },
    { id: 'room-1', centre: [10, 0], area: 30, furniture: [] },
  ],
  openings: [{ id: 'opening-0', rooms: ['room-0'], at: [0, -5], width: 2, exterior: true }],
  walls: ['shell#0', 'shell#1'],
}

const answer = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  entranceOpeningId: 'opening-0',
  rooms: [{ id: 'room-0', name: 'Ballroom', type: 'ceremony', importance: 0.9, headWallId: 'shell#1' }],
  visitOrder: ['room-0', 'room-1'],
  ...over,
})

describe('sanitiseVenueAnalysis', () => {
  it('keeps an answer that names only things the plan has', () => {
    const clean = sanitiseVenueAnalysis(answer(), asked)
    assert.ok(clean)
    assert.equal(clean.planHash, 'hash-1')
    assert.equal(clean.entranceOpeningId, 'opening-0')
    assert.equal(clean.fromModel, true)
    assert.deepEqual(clean.rooms[0], {
      id: 'room-0', name: 'Ballroom', type: 'ceremony', importance: 0.9, headWallId: 'shell#1',
    })
  })

  it('drops a head wall the plan does not have, and keeps the rest of the room', () => {
    const clean = sanitiseVenueAnalysis(answer({
      rooms: [{ id: 'room-0', name: 'Ballroom', type: 'ceremony', importance: 0.9, headWallId: 'invented#9' }],
    }), asked)
    assert.equal(clean?.rooms[0]?.headWallId, null)
    assert.equal(clean?.rooms[0]?.type, 'ceremony')
  })

  it('drops a head wall when the caller sent no walls to choose from', () => {
    const { walls: _walls, ...noWalls } = asked
    assert.equal(sanitiseVenueAnalysis(answer(), noWalls)?.rooms[0]?.headWallId, null)
  })

  it('drops rooms, openings and an order that name things the plan does not have', () => {
    const clean = sanitiseVenueAnalysis(answer({
      entranceOpeningId: 'opening-9',
      rooms: [
        { id: 'room-9', name: 'Nowhere', type: 'ceremony', importance: 1, headWallId: '' },
        { id: 'room-1', name: 'Snug', type: 'bar', importance: 0.3, headWallId: '' },
      ],
      visitOrder: ['room-1', 'room-9', 'room-1'],
    }), asked)
    assert.equal(clean?.entranceOpeningId, null)
    assert.deepEqual(clean?.rooms.map((room) => room.id), ['room-1'])
    assert.deepEqual(clean?.visitOrder, ['room-1'])
  })

  it('falls back on a type it does not know and an importance out of range', () => {
    const clean = sanitiseVenueAnalysis(answer({
      rooms: [{ id: 'room-0', name: 'Hall', type: 'nightclub', importance: 42, headWallId: '' }],
    }), asked)
    assert.equal(clean?.rooms[0]?.type, 'other')
    assert.equal(clean?.rooms[0]?.importance, 1)
  })

  it('refuses an answer that is not an answer', () => {
    assert.equal(sanitiseVenueAnalysis(null, asked), null)
    assert.equal(sanitiseVenueAnalysis('a plan', asked), null)
    assert.equal(sanitiseVenueAnalysis({ rooms: [], visitOrder: [], entranceOpeningId: 'nope' }, asked), null)
    // A nameless room is not a named room.
    assert.equal(
      sanitiseVenueAnalysis({ entranceOpeningId: '', visitOrder: [], rooms: [{ id: 'room-0', name: '  ' }] }, asked),
      null,
    )
  })
})
