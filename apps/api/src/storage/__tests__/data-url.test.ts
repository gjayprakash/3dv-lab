import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { decodeImageDataUrl } from '../data-url'

describe('decodeImageDataUrl', () => {
  it('decodes an image data URL into bytes, a content type and an extension', () => {
    const decoded = decodeImageDataUrl('data:image/png;base64,iVBORw0KGgo=')
    assert.ok(decoded)
    assert.equal(decoded.contentType, 'image/png')
    assert.equal(decoded.extension, 'png')
    assert.equal(decoded.buffer.subarray(0, 4).toString('latin1'), '\x89PNG')
    assert.equal(decodeImageDataUrl('data:image/jpeg;base64,/9j/4AAQ')?.extension, 'jpg')
  })

  it('leaves everything else alone: a bucket URL, another type, an empty body', () => {
    assert.equal(decodeImageDataUrl('https://bucket.s3.amazonaws.com/a.jpg'), null)
    assert.equal(decodeImageDataUrl('data:image/svg+xml;base64,PHN2Zz4='), null)
    assert.equal(decodeImageDataUrl('data:image/png;base64,'), null)
    assert.equal(decodeImageDataUrl(null), null)
  })
})
