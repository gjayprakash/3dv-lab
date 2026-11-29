import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import sharp from 'sharp'
import { combine, edgeAgreement, frameWithin, overlay, parseJudge, readLookCheck } from '../still-check'

/** A room-like fixture: a grid of dark lines on a light ground, so it has edges to keep. */
async function room(width: number, height: number, shift = 0): Promise<Buffer> {
  const lines: string[] = []
  for (let x = 20 + shift; x < width; x += 40) lines.push(`<rect x="${x}" y="0" width="4" height="${height}" fill="#333"/>`)
  for (let y = 20 + shift; y < height; y += 40) lines.push(`<rect x="0" y="${y}" width="${width}" height="4" fill="#333"/>`)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#e8e0d0"/>${lines.join('')}</svg>`
  return sharp(Buffer.from(svg)).jpeg({ quality: 95 }).toBuffer()
}

describe('the deterministic half', () => {
  it('keeps a frame within one percent and refuses one further off', () => {
    assert.equal(frameWithin({ width: 1536, height: 1024 }, { width: 1536, height: 1024 }), true)
    assert.equal(frameWithin({ width: 1536, height: 1024 }, { width: 1530, height: 1024 }), true)
    assert.equal(frameWithin({ width: 1536, height: 1024 }, { width: 1500, height: 1024 }), false, 'two percent off is another picture')
    assert.equal(frameWithin({ width: 1536, height: 1024 }, { width: 1024, height: 1024 }), false)
    assert.equal(frameWithin({ width: 1536, height: 1024 }, { width: 832, height: 1248 }), false)
  })

  it('scores an identical picture at one, and the same room shifted five percent far lower', async () => {
    const venue = await room(400, 267)
    assert.equal(await edgeAgreement(venue, venue), 1)
    // Every line moved twenty pixels: the room "moved".
    const shifted = await room(400, 267, 20)
    const score = await edgeAgreement(venue, shifted)
    assert.ok(score < 0.45, `shifted room scored ${score.toFixed(2)}`)
  })

  it('does not punish decoration: new edges on top of the room keep the room’s own', async () => {
    const venue = await room(400, 267)
    const dressed = await sharp(venue)
      .composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="267"><circle cx="200" cy="140" r="50" fill="#c9a227"/><rect x="60" y="180" width="280" height="30" fill="#8b0000"/></svg>`), top: 0, left: 0 }])
      .jpeg()
      .toBuffer()
    const score = await edgeAgreement(venue, dressed)
    assert.ok(score > 0.75, `decorated room scored ${score.toFixed(2)}`)
  })

  it('lays the venue half-transparent over the look, at the venue’s shape, whatever shape the look came in', async () => {
    const venue = await room(600, 400)
    const look = await sharp({ create: { width: 300, height: 200, channels: 3, background: '#102040' } }).jpeg().toBuffer()
    const ghosted = await overlay(venue, look)
    const meta = await sharp(ghosted).metadata()
    assert.equal(meta.format, 'jpeg')
    assert.equal(meta.width, 1024)
    assert.equal(meta.height, 683)
    // Half the venue's light ground, half the look's dark blue: neither picture alone.
    const { channels } = await sharp(ghosted).stats()
    const mean = channels[0]!.mean
    assert.ok(mean > 90 && mean < 170, `overlay mean ${mean.toFixed(0)} is one picture, not both`)
  })
})

describe('the judge’s answer', () => {
  it('reads a plain answer and unwraps a fenced one', () => {
    const answer = parseJudge('{"sameVenue":true,"cameraMoved":false,"keepMissing":[],"addedArchitecture":[],"timeOfDay":"night","lightingMatches":true,"shown":["brass lantern"],"missing":[],"people":false,"text":false,"verdict":"pass","notes":[]}')
    assert.equal(answer?.verdict, 'pass')
    assert.equal(answer?.timeOfDay, 'night')
    assert.equal(answer?.cameraMoved, false)
    assert.deepEqual(answer?.shown, ['brass lantern'])
    // An answer from before the camera question is read as a camera that held.
    assert.equal(parseJudge('{"sameVenue":true,"verdict":"pass"}')?.cameraMoved, false)
    assert.equal(parseJudge('{"sameVenue":true,"cameraMoved":true,"verdict":"pass"}')?.cameraMoved, true)
    assert.equal(parseJudge('```json\n{"verdict":"drift","sameVenue":true,"keepMissing":["the left pillar"],"addedArchitecture":[],"timeOfDay":"afternoon","lightingMatches":false,"shown":[],"missing":["lantern"],"people":false,"text":false,"notes":["afternoon light where night was asked for"]}\n```')?.verdict, 'drift')
  })

  it('refuses a verdict that is not one of the three, and anything that is not JSON', () => {
    assert.equal(parseJudge('{"verdict":"fine"}'), null)
    assert.equal(parseJudge('not json'), null)
    assert.equal(parseJudge(null), null)
  })
})

describe('one verdict from the two halves', () => {
  const judged = {
    sameVenue: true, cameraMoved: false, keepMissing: [] as string[], addedArchitecture: [] as string[], timeOfDay: 'night' as const, lightingMatches: true,
    shown: ['brass lantern', 'marigold garland'], missing: ['carved pillar'], people: false, text: false, verdict: 'pass' as const, notes: [] as string[],
  }

  it('passes when the judge passes, the frame held and the edges survived', () => {
    const check = combine({ frameKept: true, edgeAgreement: 0.9, judged })
    assert.equal(check.verdict, 'pass')
    assert.equal(check.sameVenue, true)
    assert.equal(check.method, 'judge')
  })

  it('takes a camera the judge saw move as a room that is not the same room: a drift, said so', () => {
    // The render that started this: the judge said "same venue" and "pass", and the roof lines stood twice in the overlay.
    const moved = combine({ frameKept: true, edgeAgreement: 0.3, judged: { ...judged, cameraMoved: true } })
    assert.equal(moved.verdict, 'drift')
    assert.equal(moved.sameVenue, false)
    assert.match(moved.notes[0] ?? '', /camera moved/)
    // When the judge already wrote it up, its own words stand alone.
    const said = combine({ frameKept: true, edgeAgreement: 0.3, judged: { ...judged, cameraMoved: true, verdict: 'drift', notes: ['the camera rose: the roof lines double in the overlay'] } })
    assert.deepEqual(said.notes, ['the camera rose: the roof lines double in the overlay'])
    // People still outrank it.
    assert.equal(combine({ frameKept: true, edgeAgreement: 0.3, judged: { ...judged, cameraMoved: true, people: true } }).verdict, 'fail')
  })

  it('holds the judge to its own bar: a pass with the lighting wrong is a drift', () => {
    assert.equal(combine({ frameKept: true, edgeAgreement: 0.9, judged: { ...judged, lightingMatches: false } }).verdict, 'drift')
    assert.equal(combine({ frameKept: true, edgeAgreement: 0.9, judged: { ...judged, shown: [], missing: ['a', 'b', 'c'] } }).verdict, 'drift', 'fewer than half the pieces shown')
    assert.equal(combine({ frameKept: true, edgeAgreement: 0.9, judged: { ...judged, people: true } }).verdict, 'fail')
  })

  it('lets the frame make things worse, and records the edges without letting them judge', () => {
    const framed = combine({ frameKept: false, edgeAgreement: 0.9, judged })
    assert.equal(framed.verdict, 'fail')
    assert.match(framed.notes[0] ?? '', /frame changed/)
    // A night look of a day photo scores low on edges with every wall in place; the judge's pass stands.
    const dim = combine({ frameKept: true, edgeAgreement: 0.2, judged })
    assert.equal(dim.verdict, 'pass')
    assert.equal(dim.edgeAgreement, 0.2)
    assert.deepEqual(dim.notes, [])
  })

  it('is unchecked, not passed, when the judge never answered — unless the measurements alone condemn it', () => {
    assert.equal(combine({ frameKept: true, edgeAgreement: 0.9, judged: null }).verdict, 'unchecked')
    assert.equal(combine({ frameKept: true, edgeAgreement: 0.9, judged: null }).method, 'frame')
    assert.equal(combine({ frameKept: false, edgeAgreement: 0.9, judged: null }).verdict, 'fail')
  })

  it('reads a stored verdict back, and refuses one that is not a verdict', () => {
    const stored = readLookCheck({ verdict: 'drift', frameKept: true, edgeAgreement: 0.6, missing: ['lantern'], notes: ['no lantern anywhere'], method: 'judge' })
    assert.equal(stored?.verdict, 'drift')
    assert.deepEqual(stored?.missing, ['lantern'])
    assert.equal(readLookCheck({ verdict: 'meh' }), null)
    assert.equal(readLookCheck(null), null)
  })
})
