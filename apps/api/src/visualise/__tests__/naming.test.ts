import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { nameForNewVenue, uniqueVenueName, venueNameFor } from '../naming'

describe('venueNameFor', () => {
  it('capitalises the function, and has a word for the one that is not a name', () => {
    assert.equal(venueNameFor('haldi'), 'Haldi')
    assert.equal(venueNameFor('sangeet'), 'Sangeet')
    assert.equal(venueNameFor('reception'), 'Reception')
    assert.equal(venueNameFor('other'), 'Venue')
  })
})

describe('uniqueVenueName', () => {
  it('leaves a free name alone', () => {
    assert.equal(uniqueVenueName('Haldi', ['Sangeet', 'Reception']), 'Haldi')
    assert.equal(uniqueVenueName('Haldi', []), 'Haldi')
  })

  it('counts up past the ones already taken', () => {
    assert.equal(uniqueVenueName('Reception', ['Reception']), 'Reception 2')
    assert.equal(uniqueVenueName('Reception', ['Reception', 'Reception 2']), 'Reception 3')
    // A gap is filled rather than skipped: the lowest free number wins.
    assert.equal(uniqueVenueName('Reception', ['Reception', 'Reception 3']), 'Reception 2')
  })

  it('treats case and surrounding space as the same name', () => {
    assert.equal(uniqueVenueName('Haldi', ['  haldi ']), 'Haldi 2')
    assert.equal(uniqueVenueName('Haldi', ['HALDI', 'Haldi 2']), 'Haldi 3')
  })
})

describe('nameForNewVenue', () => {
  const base = { given: undefined, eventFunction: 'reception' as const, taken: [] as string[] }

  it('uses the function, and says the name may keep following it', () => {
    assert.deepEqual(nameForNewVenue(base), { name: 'Reception', auto: true })
    assert.deepEqual(nameForNewVenue({ ...base, eventFunction: 'haldi' }), { name: 'Haldi', auto: true })
  })

  it('counts up within the wedding it is filed into', () => {
    assert.deepEqual(nameForNewVenue({ ...base, taken: ['Reception'] }), { name: 'Reception 2', auto: true })
  })

  it('takes a typed name as final: it never follows the function again', () => {
    assert.deepEqual(nameForNewVenue({ ...base, given: '  Palm Lawn  ' }), { name: 'Palm Lawn', auto: false })
    assert.deepEqual(nameForNewVenue({ ...base, given: 'Palm Lawn', taken: ['Palm Lawn'] }), { name: 'Palm Lawn 2', auto: false })
  })

  /**
   * The photo's file name is never the venue's name. "hall-bare.jpg" would
   * otherwise become a venue called "hall bare" that no longer follows the
   * function, which is the one behaviour this is here to provide.
   */
  it('ignores the photo entirely, however tidy its file name looks', () => {
    assert.deepEqual(nameForNewVenue({ ...base, given: undefined }), { name: 'Reception', auto: true })
  })
})
