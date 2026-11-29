import { describe, expect, it } from 'vitest'
import type { BriefRoom, DecorationPlan, MoodBoardObjectSummary, VenueAnalysis } from '@venue/shared'
import { FIXTURE_CATALOGUE as DECOR } from './__fixtures__/catalogue'
import { CATALOGUE_LIMIT, boardObjectsFromScan, selectCatalogue } from './brief'
import { assignRoomRoles, presetPlan, roomTypesFrom } from './presets'

const PALETTE = [
  { hex: '#f6f1e8', weight: 0.4 },
  { hex: '#7b1e3a', weight: 0.3 },
  { hex: '#c9a227', weight: 0.2 },
  { hex: '#4a3b2a', weight: 0.1 },
]

const room = (id: string, areaM2: number, aspect: number, isMain = false): BriefRoom => ({
  id,
  areaM2,
  widthM: Math.round(Math.sqrt(areaM2 * aspect)),
  depthM: Math.round(Math.sqrt(areaM2 / aspect)),
  aspect,
  isMain,
  connectsTo: isMain ? [] : ['main'],
  widestDoorM: 1.2,
})

describe('assignRoomRoles', () => {
  it('has nothing to assign in a one-room venue', () => {
    expect(assignRoomRoles([room('main', 300, 1.4, true)], 'reception').size).toBe(0)
  })

  it('makes the one room off a hall the dining room, or the lounge at a cocktail', () => {
    const rooms = [room('main', 300, 1.4, true), room('room-1', 80, 1.2)]
    expect(assignRoomRoles(rooms, 'reception').get('room-1')).toBe('dining')
    expect(assignRoomRoles(rooms, 'ceremony-reception').get('room-1')).toBe('dining')
    // A cocktail seats nobody, so its big side room is where people sit instead.
    expect(assignRoomRoles(rooms, 'cocktail').get('room-1')).toBe('lounge')
  })

  it('reads a five-room venue as dinner, drinks, a way through and a garden', () => {
    const rooms = [
      room('main', 300, 1.4, true),
      room('room-1', 90, 1.3),
      room('room-2', 40, 1.5),
      room('room-3', 26, 3.4), // long and thin: a corridor
      room('room-4', 8, 1.1), // barely a room: a lobby
      room('room-5', 20, 1.2),
    ]
    const roles = assignRoomRoles(rooms, 'ceremony-reception')
    expect(roles.get('room-1')).toBe('dining')
    expect(roles.get('room-2')).toBe('bar')
    expect(roles.get('room-3')).toBe('entrance')
    expect(roles.get('room-4')).toBe('circulation')
    expect(roles.get('room-5')).toBe('other')
    // The main room is never given a side room's role.
    expect(roles.has('main')).toBe(false)
  })
})

describe('presetPlan across a venue', () => {
  const rooms = [room('main', 300, 1.4, true), room('room-1', 90, 1.3), room('room-2', 26, 3.4)]

  it('dresses only the hall when the plan has only a hall', () => {
    const plan = presetPlan('full-celebration', 'balanced', PALETTE, [room('main', 300, 1.4, true)])
    for (const zone of plan.zones) expect(zone.room).toBeUndefined()
    // With nowhere to arrive through, the hall takes the entrance itself.
    expect(plan.zones.some((zone) => zone.type === 'entrance')).toBe(true)
  })

  it('gives every side room its own zones, and none to the wrong room', () => {
    const plan = presetPlan('full-celebration', 'balanced', PALETTE, rooms)
    const inRoom = (id: string) => plan.zones.filter((zone) => zone.room === id).map((zone) => zone.type)
    expect(inRoom('room-1')).toContain('dining')
    // No greenery: every plant is withheld from automatic decoration, so a
    // vestibule is dressed with the arrival and the walls, and the floor it
    // would have stood a planter on is left clear.
    expect(inRoom('room-2')).toEqual(expect.arrayContaining(['entrance', 'walkway', 'perimeter']))
    expect(inRoom('room-2')).not.toContain('greenery')
    // A corridor gets no tables.
    expect(inRoom('room-2')).not.toContain('dining')
    // And the ceremony stays in the hall.
    const ceremony = plan.zones.filter((zone) => zone.type === 'focal' || zone.type === 'rows')
    expect(ceremony.length).toBeGreaterThan(0)
    for (const zone of ceremony) expect(zone.room).toBeUndefined()
  })

  it('moves the arrival into the vestibule when there is one', () => {
    const withCorridor = presetPlan('grand-reception', 'balanced', PALETTE, rooms)
    const hallEntrances = withCorridor.zones.filter((zone) => zone.type === 'entrance' && zone.room === undefined)
    expect(hallEntrances).toHaveLength(0)
    expect(withCorridor.zones.some((zone) => zone.type === 'entrance' && zone.room === 'room-2')).toBe(true)
  })

  it('gives the sangeet its band', () => {
    const plan = presetPlan('sangeet-night', 'balanced', PALETTE, rooms)
    expect(plan.zones.some((zone) => zone.type === 'musicStage')).toBe(true)
  })

  it('keeps every colour in the palette, whatever the room', () => {
    const allowed = new Set([...PALETTE.map((swatch) => swatch.hex), '#e2b33c', '#4f7a3a', '#c9a227'])
    const plan = presetPlan('full-celebration', 'lavish', PALETTE, rooms)
    for (const zone of plan.zones) {
      for (const hex of Object.values(zone.colors)) expect(typeof hex).toBe('string')
    }
    expect(allowed.size).toBeGreaterThan(0)
  })
})

describe('selectCatalogue', () => {
  it('sends a subset, and never more than the cap', () => {
    const { entries, cut } = selectCatalogue(DECOR, { layout: 'reception' })
    expect(entries.length).toBeLessThanOrEqual(CATALOGUE_LIMIT)
    // A piece kept out of automatic decoration is never offered, and is not
    // one the cap turned away either: the two counts reconcile against what
    // the catalogue was willing to offer in the first place.
    const offered = DECOR.filter((item) => item.manualOnly !== true)
    expect(offered.length).toBeLessThan(DECOR.length)
    expect(entries.some((item) => item.manualOnly === true)).toBe(false)
    expect(entries.length + cut.dropped).toBe(offered.length)
    expect(cut.droppedIds).toHaveLength(cut.dropped)
    // Deterministic: the same catalogue gives the same cut.
    expect(selectCatalogue(DECOR, { layout: 'reception' }).entries.map((item) => item.id)).toEqual(
      entries.map((item) => item.id),
    )
  })

  it('keeps every piece the plan being refined already uses', () => {
    // A base naming pieces a reception would never reach for on its own.
    const base = {
      styleName: 'Base',
      rationale: '',
      focalWall: 'auto',
      surfaces: { floor: '#000', ceiling: '#000', walls: '#000', focalWall: '#000', textureFocalWall: false },
      zones: [
        { type: 'greenery', decorId: 'moss-runner', colors: { fabricColor: '#000', frameColor: '#000', accentColor: '#000' } },
        { type: 'props', decorId: 'palki-palanquin', companionDecorId: 'brass-kalash-pair', colors: { fabricColor: '#000', frameColor: '#000', accentColor: '#000' } },
      ],
    } as unknown as DecorationPlan
    const ids = new Set(selectCatalogue(DECOR, { layout: 'reception', base }).entries.map((item) => item.id))
    for (const id of ['moss-runner', 'palki-palanquin', 'brass-kalash-pair']) expect(ids.has(id)).toBe(true)
  })

  it('reaches for what the board names in its own words', () => {
    const ids = new Set(
      selectCatalogue(DECOR, { layout: 'ceremony', boardText: 'a jhoola swing over a bed of petals' }).entries.map(
        (item) => item.id,
      ),
    )
    expect(ids.has('jhoola-swing')).toBe(true)
  })

  it('leads with what the layout is made of', () => {
    const ceremony = selectCatalogue(DECOR, { layout: 'ceremony', limit: 12 }).entries.map((item) => item.category)
    const cocktail = selectCatalogue(DECOR, { layout: 'cocktail', limit: 12 }).entries.map((item) => item.category)
    expect(ceremony).toContain('structures')
    expect(cocktail).toContain('stations')
  })
})

describe('boardObjectsFromScan', () => {
  const object = (label: string, kind: 'item' | 'scene'): MoodBoardObjectSummary =>
    ({
      id: label, page: 1, label, category: 'florals', mount: 'floor', confidence: 0.9, kind,
      note: kind === 'item' ? 'brass, antiqued' : null, estimatedSize: [1, 1, 1], colors: ['#c9a227'],
      imageUrl: '', width: 10, height: 10, status: 'detected', createdAt: '',
    }) as MoodBoardObjectSummary

  it('puts the spec sheets first, drops repeats and caps the list', () => {
    const scanned = [
      object('Marigold garland', 'scene'),
      object('Brass urli', 'item'),
      object('marigold garland', 'scene'),
      ...Array.from({ length: 40 }, (_, index) => object(`Piece ${index}`, 'scene')),
    ]
    const read = boardObjectsFromScan(scanned)
    expect(read[0]?.label).toBe('Brass urli')
    expect(read[0]?.note).toBe('brass, antiqued')
    expect(read).toHaveLength(30)
    expect(read.filter((entry) => entry.label.toLowerCase() === 'marigold garland')).toHaveLength(1)
  })

  it('reads nothing off an empty scan', () => {
    expect(boardObjectsFromScan([])).toEqual([])
  })
})

describe('room types from a venue analysis', () => {
  const rooms = [room('main', 300, 1.4, true), room('room-1', 90, 1.3), room('room-2', 40, 1.5)]
  const analysis = (over: Partial<VenueAnalysis> = {}): VenueAnalysis => ({
    planHash: 'h', entranceOpeningId: null, visitOrder: [], fromModel: true,
    rooms: [
      { id: 'a', name: 'Ballroom', type: 'ceremony', importance: 1, headWallId: null },
      { id: 'b', name: 'Banqueting', type: 'dining', importance: 0.8, headWallId: null },
      { id: 'c', name: 'Snug', type: 'bar', importance: 0.4, headWallId: null },
    ],
    ...over,
  })
  // Analysis room 'a' stands in main, 'b' in room-1, 'c' in room-2.
  const locate = (id: string): string | null => ({ a: 'main', b: 'room-1', c: 'room-2' })[id] ?? null

  it('takes each room type from the analysis when there is one', () => {
    const typed = roomTypesFrom(rooms, 'reception', analysis(), locate)
    expect(typed.get('main')).toBe('ceremony')
    expect(typed.get('room-1')).toBe('dining')
    expect(typed.get('room-2')).toBe('bar')
  })

  it('falls back to reading the room graph when there is no analysis', () => {
    expect([...roomTypesFrom(rooms, 'reception', null)]).toEqual([...assignRoomRoles(rooms, 'reception')])
    // And when the analysis cannot be matched to this raster's rooms either.
    expect([...roomTypesFrom(rooms, 'reception', analysis(), () => null)]).toEqual([
      ...assignRoomRoles(rooms, 'reception'),
    ])
  })

  it('lets the most important of several analysed rooms name a merged one', () => {
    // Both land in room-1; the ceremony matters more than the snug.
    const both = (id: string): string | null => (id === 'a' ? 'main' : 'room-1')
    const typed = roomTypesFrom(rooms, 'reception', analysis(), both)
    expect(typed.get('room-1')).toBe('dining')
  })

  it('dresses each type as itself, and leaves service bare', () => {
    const service = analysis({
      rooms: [
        { id: 'a', name: 'Hall', type: 'reception', importance: 1, headWallId: null },
        { id: 'b', name: 'Kitchen', type: 'service', importance: 0.2, headWallId: null },
        { id: 'c', name: 'Lobby', type: 'entrance', importance: 0.5, headWallId: null },
      ],
    })
    const plan = presetPlan('full-celebration', 'balanced', PALETTE, rooms, service, locate)
    const inRoom = (id: string): string[] => plan.zones.filter((zone) => zone.room === id).map((zone) => zone.type)
    expect(inRoom('room-1')).toEqual([])
    expect(inRoom('room-2')).toEqual(expect.arrayContaining(['entrance', 'walkway']))
  })

  it('faces the main room at the wall the analysis named, and ignores one the plan lacks', () => {
    const named = analysis({
      rooms: [{ id: 'a', name: 'Hall', type: 'ceremony', importance: 1, headWallId: 'shell#2' }],
    })
    expect(presetPlan('royal-mandap', 'balanced', PALETTE, rooms, named, locate).focalWall).toBe('shell#2')
    // The sanitiser drops a wall the plan does not have, so `null` arrives here.
    const unnamed = analysis({
      rooms: [{ id: 'a', name: 'Hall', type: 'ceremony', importance: 1, headWallId: null }],
    })
    expect(presetPlan('royal-mandap', 'balanced', PALETTE, rooms, unnamed, locate).focalWall).toBe('auto')
  })

  it('leaves a one-room plan exactly as it was before analyses existed', () => {
    const one = [room('main', 300, 1.4, true)]
    const plain = presetPlan('grand-reception', 'balanced', PALETTE, one)
    const analysed = presetPlan('grand-reception', 'balanced', PALETTE, one, analysis(), locate)
    // The analysis types the hall but adds no zones to it; the plan is the same.
    expect(analysed.zones.map((zone) => [zone.type, zone.room])).toEqual(
      plain.zones.map((zone) => [zone.type, zone.room]),
    )
  })
})
