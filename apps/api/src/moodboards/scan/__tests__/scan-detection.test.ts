import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { dedupeKey, pagesToScan, sanitisePage } from '../scan-detection'

/** One well-formed page answer, with overrides for whatever a case is about. */
function page(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    hasObject: true,
    label: 'Chiavari chair',
    category: 'seating',
    mount: 'floor',
    kind: 'item',
    confidence: 0.9,
    estimatedSize: [0.45, 0.5, 0.9],
    colors: ['#C9A227', '#F6EFE3'],
    note: 'Material: gold bamboo',
    ...overrides,
  }
}

const OPTIONS = { minConfidence: 0.5 }

describe('sanitisePage', () => {
  it('keeps a well-formed page and lower-cases its colours', () => {
    const kept = sanitisePage(page(), OPTIONS)
    assert.ok(kept)
    assert.equal(kept.label, 'Chiavari chair')
    assert.equal(kept.category, 'seating')
    assert.equal(kept.mount, 'floor')
    assert.equal(kept.kind, 'item')
    assert.deepEqual(kept.estimatedSize, [0.45, 0.5, 0.9])
    assert.deepEqual(kept.colors, ['#c9a227', '#f6efe3'])
    assert.equal(kept.note, 'Material: gold bamboo')
  })

  it('reads a page that holds no piece as nothing, not as a failure', () => {
    assert.equal(sanitisePage(page({ hasObject: false }), OPTIONS), null)
    // A cover page still answers with a shape; only the flag decides.
    assert.equal(sanitisePage(page({ hasObject: false, label: 'Contents' }), OPTIONS), null)
  })

  it('refuses anything that is not an answer at all', () => {
    for (const raw of [null, 42, 'page', {}, []]) assert.equal(sanitisePage(raw, OPTIONS), null, JSON.stringify(raw))
  })

  it('files a piece it has no shelf for under other, rather than losing it', () => {
    // A board of stages, walling and canopies has nothing else to answer with,
    // and dropping those emptied whole boards.
    for (const category of ['staging', 'structure', 7, undefined]) {
      const kept = sanitisePage(page({ category }), OPTIONS)
      assert.equal(kept?.category, 'other', String(category))
      assert.equal(kept?.label, 'Chiavari chair')
    }
    for (const mount of ['sky', 42, undefined]) assert.equal(sanitisePage(page({ mount }), OPTIONS)?.mount, 'floor', String(mount))
  })

  it('drops a page with no usable label', () => {
    for (const label of ['   ', 12, '']) assert.equal(sanitisePage(page({ label }), OPTIONS), null, String(label))
  })

  it('clamps confidence into range and drops anything under the floor', () => {
    assert.equal(sanitisePage(page({ confidence: 7 }), OPTIONS)?.confidence, 1)
    for (const confidence of [-3, 'high', undefined, Number.NaN, 0.49]) {
      assert.equal(sanitisePage(page({ confidence }), OPTIONS), null, String(confidence))
    }
    assert.ok(sanitisePage(page({ confidence: 0.2 }), { minConfidence: 0.1 }))
  })

  it('reads an unrecognised kind as a scene, which is the cautious answer', () => {
    // Mistaking an arrangement for one modellable piece is the costly way to be wrong.
    for (const kind of ['diagram', 7, undefined]) assert.equal(sanitisePage(page({ kind }), OPTIONS)?.kind, 'scene', String(kind))
  })

  it('carries a note only when the page had one', () => {
    assert.equal(sanitisePage(page({ note: '  ' }), OPTIONS)?.note, null)
    assert.equal(sanitisePage(page({ note: 42 }), OPTIONS)?.note, null)
  })

  it('bounds an absurd size and zeroes one it cannot read', () => {
    assert.equal(sanitisePage(page({ estimatedSize: [900, 0.5, 0.9] }), OPTIONS)?.estimatedSize[0], 30)
    assert.deepEqual(sanitisePage(page({ estimatedSize: 'big' }), OPTIONS)?.estimatedSize, [0, 0, 0])
  })

  it('keeps at most three distinct hex colours and ignores anything else', () => {
    const kept = sanitisePage(page({ colors: ['#aabbcc', 'gold', '#AABBCC', '#112233', '#445566', '#778899'] }), OPTIONS)
    assert.deepEqual(kept?.colors, ['#aabbcc', '#112233', '#445566'])
  })
})

describe('dedupeKey', () => {
  it('reads the same piece named differently as the same piece', () => {
    assert.equal(dedupeKey('Chandelier'), dedupeKey('Chandeliers'))
    assert.equal(dedupeKey('Pathway Walling'), dedupeKey('pathway  walling'))
    assert.equal(dedupeKey('Round table'), dedupeKey('Round-Table'))
  })

  it('keeps genuinely different pieces apart', () => {
    assert.notEqual(dedupeKey('Round table'), dedupeKey('Buffet table'))
    assert.notEqual(dedupeKey('Arch'), dedupeKey('Archway lighting'))
  })

  it('does not mistake a word ending in s for a plural', () => {
    // "Glass" must not collapse to "gla", nor collide with "Glasses".
    assert.equal(dedupeKey('Glass'), 'glass')
    assert.equal(dedupeKey('Brass urn'), 'brass urn')
  })
})

describe('pagesToScan', () => {
  it('scans every page when no ceiling is set', () => {
    assert.equal(pagesToScan(44, null), 44)
    assert.equal(pagesToScan(1, null), 1)
  })

  it('caps a long board and leaves a short one alone', () => {
    assert.equal(pagesToScan(40, 10), 10)
    assert.equal(pagesToScan(3, 10), 3)
    assert.equal(pagesToScan(10, 10), 10)
  })

  it('treats a board with no readable page count as nothing to scan', () => {
    for (const count of [0, -2, Number.NaN]) assert.equal(pagesToScan(count, 10), 0)
    assert.equal(pagesToScan(0, null), 0)
  })

  it('never scans fewer than one page when there is one to scan', () => {
    assert.equal(pagesToScan(5, 0), 1)
  })
})
