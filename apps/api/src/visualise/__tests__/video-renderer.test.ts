import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { VIDEO_NEGATIVE, VIDEO_PADDED, VIDEO_PRESERVATION_PREAMBLE, VIDEO_STEADIER, VIDEO_WALK, assembleVideoPrompt } from '../video-renderer'
import { parseCheck } from '../video-check'

describe('the instruction a walkthrough is filmed from', () => {
  const parts = {
    keep: ['the six white pillars', 'the coffered ceiling'],
    lighting: 'warm evening light from the left.',
  }

  it('puts the rule first, the architecture next, the light, and the walk last', () => {
    const prompt = assembleVideoPrompt(parts)
    const order = [
      prompt.indexOf(VIDEO_PRESERVATION_PREAMBLE),
      prompt.indexOf('the six white pillars unchanged'),
      prompt.indexOf('warm evening light'),
      prompt.indexOf(VIDEO_WALK),
    ]
    assert.deepEqual(order, [...order].sort((a, b) => a - b), 'each part comes after the one before it')
    assert.ok(order.every((at) => at >= 0), 'and every part is there')
  })

  it('writes each kept thing as unchanged once, however the brief wrote it', () => {
    const prompt = assembleVideoPrompt({ ...parts, keep: ['the six white pillars unchanged', 'the coffered ceiling unchanged.', 'the lawn'] })
    assert.match(prompt, /the six white pillars unchanged; the coffered ceiling unchanged; the lawn unchanged\./)
    assert.equal(prompt.includes('unchanged unchanged'), false)
  })

  it('gives a phrase about the light a subject, and leaves a sentence as it is', () => {
    assert.match(assembleVideoPrompt(parts), /The light is warm evening light from the left\. It stays that way/)
    const sentence = assembleVideoPrompt({ keep: [], lighting: 'The photograph shows soft late-day light across the lawn.' })
    assert.match(sentence, /The photograph shows soft late-day light across the lawn\. It stays that way/)
    assert.equal(sentence.includes('The light is The'), false)
  })

  it('leaves out what the brief did not say, rather than writing an empty sentence', () => {
    const bare = assembleVideoPrompt({ keep: [], lighting: '   ' })
    assert.equal(bare.includes('Keep, exactly as photographed'), false)
    assert.equal(bare.includes('The light is'), false)
    assert.ok(bare.startsWith(VIDEO_PRESERVATION_PREAMBLE))
    assert.ok(bare.endsWith(VIDEO_WALK))
  })

  it('explains the soft bands only when the frame has them, and walks gentler only on the retry', () => {
    const plain = assembleVideoPrompt(parts)
    assert.equal(plain.includes(VIDEO_PADDED), false)
    assert.equal(plain.includes(VIDEO_STEADIER), false)
    const padded = assembleVideoPrompt({ ...parts, padded: true })
    assert.ok(padded.includes(VIDEO_PADDED))
    assert.ok(padded.indexOf(VIDEO_PADDED) > padded.indexOf(VIDEO_WALK), 'after the walk, since it is about this frame')
    assert.ok(assembleVideoPrompt({ ...parts, steadier: true }).endsWith(VIDEO_STEADIER))
  })

  it('asks for a camera that moves, and rules out the ways the first films went wrong', () => {
    for (const phrase of ['walks slowly', 'moves forward the whole time', 'never stands still', 'never zooms', 'nothing cut off']) assert.ok(VIDEO_WALK.includes(phrase), phrase)
    assert.ok(VIDEO_PRESERVATION_PREAMBLE.includes('complete from the very first frame'))
    for (const failure of ['morphing', 'flickering', 'cuts', 'people', 'static camera', 'decorations appearing', 'black bars']) assert.ok(VIDEO_NEGATIVE.includes(failure), failure)
  })
})

describe('the verdict, as it comes back', () => {
  it('reads a plain answer', () => {
    const check = parseCheck('{"verdict":"drift","score":0.62,"notes":["a second chandelier appears halfway"]}')
    assert.deepEqual(check, { verdict: 'drift', score: 0.62, notes: ['a second chandelier appears halfway'], method: 'video' })
  })

  it('unwraps a fenced one, as the stylist answers are unwrapped', () => {
    assert.equal(parseCheck('```json\n{"verdict":"pass","score":1,"notes":[]}\n```')?.verdict, 'pass')
  })

  it('refuses a verdict that is not one of the three, rather than colouring it green', () => {
    assert.equal(parseCheck('{"verdict":"probably fine","score":1,"notes":[]}'), null)
    assert.equal(parseCheck('{"score":1}'), null)
    assert.equal(parseCheck('not json at all'), null)
    assert.equal(parseCheck(null), null)
  })

  it('holds the score to nought and one, and drops notes that are not sentences', () => {
    const check = parseCheck('{"verdict":"fail","score":8,"notes":["the room changes",42,"  "]}')
    assert.equal(check?.score, 1)
    assert.deepEqual(check?.notes, ['the room changes'])
  })
})
