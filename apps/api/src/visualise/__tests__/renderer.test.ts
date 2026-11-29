import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { DesignBrief } from '@venue/shared'
import { GEMINI_ASPECTS, snapAspect } from '../render-images'
import { PRESERVATION_FIXED, ZONE_PLAN, lightingSentence, renderPrompt, roleBlock, type RenderReference } from '../renderer'

const brief: DesignBrief = {
  venueRead: { kind: 'hall', focalArea: 'stage', lighting: 'afternoon daylight from the left', keep: ['the six pillars'], alreadyDecorated: false, decoratedReason: '' },
  lighting: { timeOfDay: 'night', source: 'warm string lights and candle light, the room otherwise dark', reason: 'the notes say night time' },
  mustShow: [{ objectId: 'o1', label: 'brass lantern' }],
  mayOmit: [],
  concept: 'A night reception under string lights.',
  editPrompt: 'LIGHTING: Night. ARCHITECTURE: the six pillars unchanged, wrapped in jasmine. GROUND: round tables. STAGE / FOCAL: a backdrop on the far wall.',
  negativePrompt: 'no people',
  palette: ['#c9a227'],
  pieces: [],
}
const references: RenderReference[] = [
  { role: 'style', name: 'the mood board', image: Buffer.alloc(0) },
  { role: 'object', name: 'brass lantern', image: Buffer.alloc(0) },
  { role: 'object', name: 'marigold garland', image: Buffer.alloc(0) },
]

describe('the preamble', () => {
  it('locks the camera and the architecture, and no longer the sky or the light', () => {
    assert.match(PRESERVATION_FIXED, /camera position, lens, angle and crop/)
    assert.match(PRESERVATION_FIXED, /do not move, change shape, multiply or disappear/)
    assert.equal(/sky/.test(PRESERVATION_FIXED), false)
    assert.equal(/nothing else changed/.test(PRESERVATION_FIXED), false)
  })

  it('keeps the photograph’s light when nothing decided otherwise, and names the change when something did', () => {
    assert.equal(lightingSentence({ timeOfDay: 'as-photographed', source: '', reason: '' }), "Keep the photograph's own lighting and time of day.")
    const night = lightingSentence(brief.lighting)
    assert.match(night, /^Change the time of day to night: warm string lights and candle light, the room otherwise dark\./)
    assert.match(night, /only the light, the sky seen through openings, and the decoration change/)
  })
})

describe('the role block', () => {
  it('says which image is the venue — the last — and names every reference by what it is for', () => {
    const block = roleBlock(references)
    assert.match(block, /The last image \(image 4\) is the venue photograph\. It is the image to edit/)
    assert.match(block, /"The mood board" \(image 1\) shows the style, palette, materials and pieces to match/)
    assert.match(roleBlock([{ ...references[0]!, shows: ['Stage', 'Sofa Lounge'] }]), /Its pages show: Stage, Sofa Lounge\./)
    assert.match(block, /"Brass lantern" \(image 2\), "Marigold garland" \(image 3\) are the exact pieces to place in the venue: add them/)
  })

  it('has only the venue to name when there are no references, and gets stricter on the retry', () => {
    assert.match(roleBlock([]), /^The image is the venue photograph\./)
    assert.equal(/Place every listed piece/.test(roleBlock(references)), false)
    assert.match(roleBlock(references, true), /Place every listed piece; do not substitute similar ones\. Do not move any wall, pillar, window or door\./)
  })
})

describe('the whole render prompt', () => {
  it('in briefed mode: the rule, the light, the roles, then the stylist’s full edit prompt', () => {
    const prompt = renderPrompt({ brief, references, mode: 'briefed', notes: 'night time please' })
    const order = [prompt.indexOf(PRESERVATION_FIXED), prompt.indexOf('Change the time of day to night'), prompt.indexOf('The last image (image 4)'), prompt.indexOf('LIGHTING: Night. ARCHITECTURE')]
    assert.deepEqual(order, [...order].sort((a, b) => a - b))
    assert.ok(order.every((at) => at >= 0))
    assert.equal(prompt.includes('night time please'), false, 'the notes reached the render through the brief, not verbatim')
  })

  it('in direct mode: the same rule, light and roles, then the concept, the zone plan and the couple’s own notes — no edit prompt', () => {
    const prompt = renderPrompt({ brief, references, mode: 'direct', notes: 'night time please' })
    assert.match(prompt, /A night reception under string lights\./)
    assert.ok(prompt.includes(ZONE_PLAN), 'every zone dressed, densely, every time')
    assert.ok(prompt.indexOf(ZONE_PLAN) > prompt.indexOf('A night reception under string lights'))
    assert.match(prompt, /The couple's own notes, to be followed exactly: night time please/)
    assert.equal(prompt.includes('ARCHITECTURE:'), false)
    assert.ok(prompt.startsWith(PRESERVATION_FIXED))
  })
})

describe('the output shape', () => {
  it('snaps a venue’s ratio to the nearest the model makes', () => {
    assert.equal(snapAspect({ width: 1536, height: 1024 }), '3:2')
    assert.equal(snapAspect({ width: 1920, height: 1080 }), '16:9')
    assert.equal(snapAspect({ width: 2828, height: 4242 }), '2:3')
    assert.equal(snapAspect({ width: 1000, height: 1000 }), '1:1')
    assert.equal(snapAspect({ width: 1600, height: 1100 }), '3:2', 'between 3:2 and 4:3, the nearer wins')
    assert.ok(GEMINI_ASPECTS.includes(snapAspect({ width: 7, height: 3 })))
  })
})
