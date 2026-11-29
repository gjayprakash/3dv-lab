import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { BadRequestException, UnsupportedMediaTypeException } from '@nestjs/common'
import sharp from 'sharp'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { prepareImage, sniff, type UploadedPart } from '../intake'

function part(buffer: Buffer, mimetype = 'application/octet-stream'): UploadedPart {
  return { fieldname: 'venue', originalname: 'x', mimetype, size: buffer.length, buffer }
}

/** An ISO-BMFF header with a HEIC brand: what an iPhone photo starts with. */
function heicHeader(brand = 'heic'): Buffer {
  return Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftyp'), Buffer.from(brand), Buffer.alloc(16)])
}

describe('sniff', () => {
  it('reads the container from the bytes', async () => {
    assert.equal(sniff(await sharp({ create: { width: 8, height: 8, channels: 3, background: '#fff' } }).jpeg().toBuffer()), 'jpeg')
    assert.equal(sniff(await sharp({ create: { width: 8, height: 8, channels: 3, background: '#fff' } }).png().toBuffer()), 'png')
    assert.equal(sniff(await sharp({ create: { width: 8, height: 8, channels: 3, background: '#fff' } }).webp().toBuffer()), 'webp')
    assert.equal(sniff(heicHeader('heic')), 'heic')
    assert.equal(sniff(heicHeader('mif1')), 'heic')
    assert.equal(sniff(Buffer.from('%PDF-1.4 not a picture at all')), null)
  })
})

describe('prepareImage', () => {
  /**
   * A real HEIC, the kind an iPhone produces, decoded end to end.
   *
   * The fixture is a genuine HEVC-coded HEIF written by macOS rather than a
   * crafted header, because the thing worth pinning is that the decoder is
   * wired in and works — the header alone only proves the sniffer runs. It
   * is 488 bytes, so it costs the repository nothing.
   */
  it('decodes a real HEIC into the JPEG everything downstream expects', async () => {
    const buffer = readFileSync(path.resolve(process.cwd(), 'src/visualise/__tests__/fixtures/iphone-photo.heic'))
    assert.equal(sniff(buffer), 'heic')

    const out = await prepareImage(part(buffer, 'image/heic'), 'cover')
    assert.equal(out.contentType, 'image/jpeg')
    assert.equal(out.extension, 'jpg')
    assert.equal(sniff(out.buffer), 'jpeg', 'what comes back has to be readable as a JPEG, not merely labelled one')
    assert.equal(out.width, 96)
    assert.equal(out.height, 64)
  })

  /**
   * A HEIC the decoder cannot read is still turned away, and this is how:
   * a real brand with nothing behind it. The format is accepted; this file
   * is not.
   */
  it('sends HEIC to the decoder instead of refusing it outright', async () => {
    await assert.rejects(prepareImage(part(heicHeader(), 'image/jpeg'), 'venue'), (error: unknown) => {
      assert.ok(error instanceof UnsupportedMediaTypeException, 'a broken HEIC should not read as a broken request')
      // Not "this server cannot read HEIC": it can, this one file could not.
      assert.doesNotMatch((error as Error).message, /cannot read yet/)
      assert.match((error as Error).message, /could not be read/)
      return true
    })
  })

  it('names HEIC among the formats it takes, so the refusal is not misleading', async () => {
    await assert.rejects(prepareImage(part(Buffer.from('%PDF-1.4 ......'), 'image/png'), 'venue'), (error: unknown) => {
      assert.match((error as Error).message, /HEIC/)
      return true
    })
  })

  it('refuses a file that is not an image, whatever the client called it', async () => {
    await assert.rejects(prepareImage(part(Buffer.from('%PDF-1.4 ......'), 'image/png'), 'reference'), BadRequestException)
  })

  it('stores as JPEG and reports the stored size', async () => {
    const png = await sharp({ create: { width: 640, height: 480, channels: 3, background: '#aabbcc' } }).png().toBuffer()
    const out = await prepareImage(part(png, 'image/png'), 'venue')
    assert.equal(out.contentType, 'image/jpeg')
    assert.equal(out.extension, 'jpg')
    assert.equal(out.width, 640)
    assert.equal(out.height, 480)
    assert.equal(sniff(out.buffer), 'jpeg')
  })

  it('brings a photo over the pixel cap down, keeping its shape', async () => {
    // 4500 × 3000 = 13.5 MP, over the 12 MP cap.
    const big = await sharp({ create: { width: 4500, height: 3000, channels: 3, background: '#ccc' } }).jpeg({ quality: 60 }).toBuffer()
    const out = await prepareImage(part(big), 'venue')
    assert.ok(out.width * out.height <= 12_000_000, `${out.width}x${out.height}`)
    assert.ok(Math.abs(out.width / out.height - 1.5) < 0.01, 'aspect kept')
  })

  it('bakes EXIF orientation in, so a sideways phone photo comes out upright', async () => {
    // A landscape buffer tagged as rotated 90°: upright it is portrait.
    const tagged = await sharp({ create: { width: 300, height: 200, channels: 3, background: '#ddd' } }).jpeg().withMetadata({ orientation: 6 }).toBuffer()
    const out = await prepareImage(part(tagged), 'venue')
    assert.equal(out.width, 200)
    assert.equal(out.height, 300)
    assert.equal((await sharp(out.buffer).metadata()).orientation ?? 1, 1)
  })
})
