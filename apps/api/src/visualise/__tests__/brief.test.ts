import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { UNPLACED_REASON, catalogueFor, decideTimeOfDay, excuseUnplaced, timeOfDayIn, validateBrief } from '../brief'

/** A brief the model might plausibly return for a pillared hall. */
function good(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    venueRead: {
      kind: 'indoor banquet hall with a stage on the far wall',
      focalArea: 'the stage, which the room already faces',
      lighting: 'warm evening tungsten from the chandeliers',
      keep: ['the six white pillars', 'the coffered ceiling'],
    },
    concept: 'A marigold and ivory pheras: a four-pillar mandap on the stage, garlands between the pillars, rows of ivory chairs.',
    editPrompt:
      'Add a four-pillar mandap draped in ivory silk on the existing stage, marigold garlands hung between the six white pillars unchanged, the coffered ceiling unchanged with warm string lights beneath it, rows of ivory chairs facing the stage. Warm evening light.',
    negativePrompt: 'no people, no text',
    palette: ['#F2A900', '#fdf6e3', 'not-a-hex', '#8b0000'],
    pieces: ['Four-Pillar Mandap', 'Ceremony Chair'],
    ...overrides,
  }
}

describe('validateBrief', () => {
  it('accepts a brief that keeps what it says it keeps', () => {
    const brief = validateBrief(good(), { indoor: true })
    assert.deepEqual(brief.venueRead.keep, ['the six white pillars', 'the coffered ceiling'])
    assert.equal(brief.pieces.length, 2)
  })

  it('reads whether the room is already decorated, and treats an older brief as bare', () => {
    const base = good()
    const decorated = validateBrief({ ...base, venueRead: { ...(base.venueRead as Record<string, unknown>), alreadyDecorated: true, decoratedReason: 'Drapes and a dressed stage from a previous event.' } }, { indoor: true })
    assert.equal(decorated.venueRead.alreadyDecorated, true)
    assert.match(decorated.venueRead.decoratedReason, /Drapes/)
    const older = validateBrief(good(), { indoor: true })
    assert.equal(older.venueRead.alreadyDecorated, false)
    assert.equal(older.venueRead.decoratedReason, '')
  })

  it('keeps only real hexes in the palette, lower-cased, and drops the rest quietly', () => {
    const brief = validateBrief(good(), { indoor: true })
    assert.deepEqual(brief.palette, ['#f2a900', '#fdf6e3', '#8b0000'])
  })

  it('refuses a brief that lists something to keep but never tells the image model', () => {
    const raw = good({ editPrompt: 'Add a mandap on the stage with marigold garlands and rows of ivory chairs, warm evening light throughout the whole room.' })
    assert.throws(() => validateBrief(raw, { indoor: true }), /keep .*pillars.*never tells the image model/)
  })

  it('names every missing item, not just the first', () => {
    const raw = good({ editPrompt: 'Add a mandap on the stage with marigold garlands and rows of ivory chairs facing it, warm evening light throughout.' })
    assert.throws(() => validateBrief(raw, { indoor: true }), /pillars.*ceiling/s)
  })

  it('refuses an indoor brief with nothing to keep', () => {
    const raw = good({ venueRead: { ...(good().venueRead as object), keep: [] } })
    assert.throws(() => validateBrief(raw, { indoor: true }), /keeps no architecture/)
  })

  it('lets a lawn keep nothing', () => {
    const raw = good({ venueRead: { ...(good().venueRead as object), keep: [] } })
    assert.doesNotThrow(() => validateBrief(raw, { indoor: false }))
  })

  it('refuses an edit prompt too short to paint from', () => {
    assert.throws(() => validateBrief(good({ editPrompt: 'mandap' }), { indoor: true }), /too short/)
  })

  it('refuses a brief with no concept for the couple', () => {
    assert.throws(() => validateBrief(good({ concept: '   ' }), { indoor: true }), /no concept/)
  })

  it('refuses anything that is not an object with a venue reading', () => {
    assert.throws(() => validateBrief(null, { indoor: true }), /not an object/)
    assert.throws(() => validateBrief({ concept: 'x' }, { indoor: true }), /no venue reading/)
  })
})

describe('catalogueFor', () => {
  it('leads with structures for pheras and with tables for a reception', () => {
    assert.equal(catalogueFor('pheras')[0]?.category, 'structures')
    assert.equal(catalogueFor('reception')[0]?.category, 'tables')
  })

  it('is short enough to read and never empty', () => {
    for (const fn of ['haldi', 'mehendi', 'sangeet', 'pheras', 'reception', 'other'] as const) {
      const list = catalogueFor(fn)
      assert.ok(list.length > 0 && list.length <= 28, `${fn}: ${list.length}`)
      for (const item of list) assert.ok((item.description ?? '').length > 0, `${item.id} has no description`)
    }
  })
})

/** A brief as the model returns it now: the decision made, the board's pieces placed, the four parts labelled. */
function fresh(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ...good(),
    lighting: { timeOfDay: 'night', source: 'warm string lights and candle light, the room otherwise dark', reason: 'the notes say night time' },
    mustShow: [{ objectId: 'obj-1', label: 'brass lantern' }],
    mayOmit: [{ objectId: 'obj-2', reason: 'a swing needs a lawn; this is a hall' }],
    editPrompt:
      'LIGHTING: Night. The room is lit only by warm string lights and candle light. ARCHITECTURE: the six white pillars unchanged wrapped in jasmine, the coffered ceiling unchanged. GROUND: rows of ivory chairs along an aisle runner. STAGE / FOCAL: a four-pillar mandap on the existing stage with a brass lantern at each corner.',
    ...overrides,
  }
}
const objects = [
  { id: 'obj-1', label: 'brass lantern', kind: 'item' as const },
  { id: 'obj-2', label: 'floral swing', kind: 'item' as const },
  { id: 'obj-3', label: 'a dressed table', kind: 'scene' as const },
]
const night = { allowed: ['night'] as const, reason: 'the notes say night time', rule: 'notes' as const }

describe('validateBrief, on a fresh brief', () => {
  it('accepts a brief that decided the light, placed every board piece and wrote all four parts', () => {
    const brief = validateBrief(fresh(), { indoor: true, fresh: true, boardObjects: objects, expected: night })
    assert.equal(brief.lighting.timeOfDay, 'night')
    assert.deepEqual(brief.mustShow, [{ objectId: 'obj-1', label: 'brass lantern' }])
    assert.equal(brief.mayOmit[0]?.reason, 'a swing needs a lawn; this is a hall')
  })

  it('refuses a brief that contradicts the notes on the time of day, and names both', () => {
    assert.throws(
      () => validateBrief(fresh({ lighting: { timeOfDay: 'afternoon', source: '', reason: '' } }), { indoor: true, fresh: true, boardObjects: objects, expected: night }),
      /The notes say night time, but the brief decided afternoon/,
    )
  })

  it('lets a daytime word allow either morning or afternoon', () => {
    const day = { allowed: ['morning', 'afternoon'] as const, reason: 'the notes say daytime', rule: 'notes' as const }
    assert.equal(validateBrief(fresh({ lighting: { timeOfDay: 'morning', source: 'sun', reason: 'daytime' } }), { indoor: true, fresh: true, boardObjects: objects, expected: day }).lighting.timeOfDay, 'morning')
  })

  it('refuses a brief that silently drops a board piece — neither shown nor excused', () => {
    assert.throws(() => validateBrief(fresh({ mayOmit: [] }), { indoor: true, fresh: true, boardObjects: objects, expected: night }), /neither shows nor excuses “floral swing”/)
  })

  it('refuses a brief that promises a piece and never tells the image model where it goes', () => {
    assert.throws(
      () => validateBrief(fresh({ editPrompt: fresh().editPrompt!.toString().replace('with a brass lantern at each corner', '') }), { indoor: true, fresh: true, boardObjects: objects, expected: night }),
      /promises “brass lantern” from the board but never tells the image model so/,
    )
  })

  it('holds mustShow to ten, excusing the rest with a reason rather than dropping them', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ id: `p${i}`, label: `piece ${i}`, kind: 'item' as const }))
    const brief = validateBrief(
      fresh({ mustShow: many.map((o) => ({ objectId: o.id, label: o.label })), mayOmit: [], editPrompt: `${fresh().editPrompt} ${many.map((o) => o.label).join(', ')}.` }),
      { indoor: true, fresh: true, boardObjects: many, expected: night },
    )
    assert.equal(brief.mustShow.length, 10)
    assert.equal(brief.mayOmit.length, 2)
    assert.match(brief.mayOmit[0]?.reason ?? '', /beyond the 10 pieces/)
  })

  it('refuses an edit prompt missing one of its four parts, and names it', () => {
    assert.throws(
      () => validateBrief(fresh({ editPrompt: 'LIGHTING: Night. ARCHITECTURE: the six white pillars unchanged, the coffered ceiling unchanged. STAGE: a mandap with a brass lantern.' }), { indoor: true, fresh: true, boardObjects: objects, expected: night }),
      /missing its GROUND part/,
    )
  })

  it('refuses a fresh brief with no lighting decision at all', () => {
    assert.throws(() => validateBrief(good(), { indoor: true, fresh: true }), /made no lighting decision/)
  })

  it('still reads an older stored brief leniently: no decision means as photographed', () => {
    const older = validateBrief(good(), { indoor: true })
    assert.equal(older.lighting.timeOfDay, 'as-photographed')
    assert.deepEqual(older.mustShow, [])
  })
})

describe('timeOfDayIn', () => {
  it('reads the time words a couple would write', () => {
    assert.deepEqual(timeOfDayIn('please make it night time')?.allowed, ['night'])
    assert.equal(timeOfDayIn('an evening reception')?.allowed[0], 'dusk')
    assert.equal(timeOfDayIn('at sunset')?.allowed[0], 'golden-hour')
    assert.deepEqual(timeOfDayIn('a bright daytime haldi')?.allowed, ['morning', 'afternoon'])
    assert.equal(timeOfDayIn('morning pheras')?.allowed[0], 'morning')
    assert.equal(timeOfDayIn('keep the chandeliers, no stage'), null)
    assert.equal(timeOfDayIn(null), null)
  })

  it('takes the first time word when there are two', () => {
    assert.equal(timeOfDayIn('afternoon tea, then night dancing')?.allowed[0], 'afternoon')
  })
})

describe('decideTimeOfDay', () => {
  it('notes beat everything, then the concept, then the preset, then the function, then the photo', () => {
    assert.equal(decideTimeOfDay({ notes: 'night time', concept: 'a morning look', board: { direction: 'A daytime mehendi' }, eventFunction: 'haldi' }).rule, 'notes')
    assert.equal(decideTimeOfDay({ notes: 'keep the chandeliers', concept: 'A sunset ceremony on the lawn.', board: null, eventFunction: 'pheras' }).rule, 'concept')
    const preset = decideTimeOfDay({ notes: null, concept: null, board: { direction: 'A night sangeet: a lit stage…' }, eventFunction: 'haldi' })
    assert.deepEqual([preset.rule, preset.allowed], ['preset', ['night']])
    assert.deepEqual(decideTimeOfDay({ notes: null, concept: null, board: null, eventFunction: 'reception' }).allowed, ['night'])
    assert.deepEqual(decideTimeOfDay({ notes: null, concept: null, board: null, eventFunction: 'mehendi' }).allowed, ['morning', 'afternoon'])
    const photo = decideTimeOfDay({ notes: null, concept: null, board: null, eventFunction: 'pheras' })
    assert.deepEqual([photo.rule, photo.allowed], ['photo', ['as-photographed']])
  })

  it('writes the reason the brief should echo', () => {
    assert.equal(decideTimeOfDay({ notes: 'night time please', concept: null, board: null, eventFunction: 'pheras' }).reason, 'the notes say night time')
  })
})

describe('excuseUnplaced', () => {
  it('excuses, by name, every board piece the stylist neither promised nor excused — and only those', () => {
    const raw = fresh({ mayOmit: [] })
    const excused = excuseUnplaced(raw, objects)
    assert.deepEqual(excused?.mayOmit, [{ objectId: 'obj-2', reason: UNPLACED_REASON }])
    // The completed brief then passes: nothing was dropped without a word.
    const brief = validateBrief(excused, { indoor: true, fresh: true, boardObjects: objects, expected: night })
    assert.equal(brief.mayOmit[0]?.reason, UNPLACED_REASON)
  })

  it('has nothing to do when every piece is placed, or when there is no board', () => {
    assert.equal(excuseUnplaced(fresh(), objects), null)
    assert.equal(excuseUnplaced(fresh({ mayOmit: [] }), []), null)
    assert.equal(excuseUnplaced('not a brief', objects), null)
  })
})
