import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { safeFilename } from '../visualise.service'

describe('the name a download arrives under', () => {
  it('keeps the name the client composed, as one run of words', () => {
    // The client separates the canvas from the theme with a double hyphen; runs of anything else become one.
    assert.equal(safeFilename('venue-23-sep--ivory-mandap-1.jpg', 'Venue 23 Sep'), 'venue-23-sep-ivory-mandap-1.jpg')
    assert.equal(safeFilename('Lawn at Dusk — Look 2.jpg', 'Venue'), 'lawn-at-dusk-look-2.jpg')
  })

  it('cannot carry anything else into the header', () => {
    // A quote would end the header's filename and a semicolon would start another parameter.
    assert.equal(safeFilename('../../etc/passwd"; x=', 'Venue 23 Sep'), 'etc-passwd-x.jpg')
    assert.equal(safeFilename('a\r\nContent-Type: text/html', 'Venue'), 'a-content-type-text-html.jpg')
    assert.match(safeFilename('x'.repeat(500), 'Venue'), /^x{80}\.jpg$/)
  })

  it('falls back to the canvas, and then to a plain word', () => {
    assert.equal(safeFilename(undefined, 'Venue 23 Sep'), 'venue-23-sep.jpg')
    assert.equal(safeFilename('***', '???'), 'venue.jpg')
  })
})
