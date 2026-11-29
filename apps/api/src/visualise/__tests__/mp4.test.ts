import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { readMp4 } from '../mp4'

/**
 * A minimal but real MP4 box tree: `ftyp`, then `moov` holding `mvhd` and a
 * `trak` with its `tkhd`. Built here rather than checked in as a fixture so
 * the numbers under test are visible in the test.
 */
function box(name: string, body: Buffer): Buffer {
  const header = Buffer.alloc(8)
  header.writeUInt32BE(body.length + 8, 0)
  header.write(name, 4, 'latin1')
  return Buffer.concat([header, body])
}

function mvhd({ timescale, duration, version = 0 }: { timescale: number; duration: number; version?: 0 | 1 }): Buffer {
  if (version === 1) {
    const body = Buffer.alloc(4 + 28)
    body.writeUInt8(1, 0)
    body.writeUInt32BE(timescale, 4 + 16)
    body.writeBigUInt64BE(BigInt(duration), 4 + 20)
    return box('mvhd', body)
  }
  const body = Buffer.alloc(4 + 100)
  body.writeUInt32BE(timescale, 4 + 8)
  body.writeUInt32BE(duration, 4 + 12)
  return box('mvhd', body)
}

/** Version 0: version and flags, 20 bytes of times and ids, 52 of reserved fields and the matrix, then the size. */
function tkhd({ width, height }: { width: number; height: number }): Buffer {
  const sizeAt = 4 + 20 + 52
  const body = Buffer.alloc(sizeAt + 8)
  body.writeUInt32BE(width * 65536, sizeAt)
  body.writeUInt32BE(height * 65536, sizeAt + 4)
  return box('tkhd', body)
}

describe('reading a finished film', () => {
  it('finds the length and the frame size', () => {
    const file = Buffer.concat([
      box('ftyp', Buffer.from('isomiso2avc1mp41', 'latin1')),
      box('moov', Buffer.concat([mvhd({ timescale: 1000, duration: 6040 }), box('trak', tkhd({ width: 1280, height: 720 }))])),
    ])
    assert.deepEqual(readMp4(file), { durationMs: 6040, width: 1280, height: 720 })
  })

  it('reads the sixty-four-bit header some encoders write', () => {
    const file = box('moov', Buffer.concat([mvhd({ timescale: 90_000, duration: 900_000, version: 1 }), box('trak', tkhd({ width: 720, height: 1280 }))]))
    assert.deepEqual(readMp4(file), { durationMs: 10_000, width: 720, height: 1280 })
  })

  it('takes the picture track and steps over a soundtrack, whichever comes first', () => {
    const silent = box('trak', tkhd({ width: 0, height: 0 }))
    const picture = box('trak', tkhd({ width: 1920, height: 1080 }))
    const file = box('moov', Buffer.concat([mvhd({ timescale: 600, duration: 3600 }), silent, picture]))
    assert.deepEqual(readMp4(file), { durationMs: 6000, width: 1920, height: 1080 })
  })

  it('agrees with a file written by an encoder, not by this test', async () => {
    // Built by ffmpeg, so the offsets are the ones real players read; a
    // fixture written with the same arithmetic as the reader would agree with
    // a reader that is wrong.
    const { execFileSync } = await import('node:child_process')
    const { mkdtempSync, readFileSync, rmSync } = await import('node:fs')
    const { join } = await import('node:path')
    const { tmpdir } = await import('node:os')
    let ffmpeg: string
    try {
      ffmpeg = execFileSync('which', ['ffmpeg']).toString().trim()
    } catch {
      return // No encoder on this machine; the hand-built cases above still cover the parsing.
    }
    const dir = mkdtempSync(join(tmpdir(), 'mp4-'))
    try {
      const file = join(dir, 'clip.mp4')
      execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=1280x720:rate=24:duration=6', '-pix_fmt', 'yuv420p', '-y', file])
      assert.deepEqual(readMp4(readFileSync(file)), { durationMs: 6000, width: 1280, height: 720 })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('answers nulls rather than throwing on anything that is not a film', () => {
    assert.deepEqual(readMp4(Buffer.alloc(0)), { durationMs: null, width: null, height: null })
    assert.deepEqual(readMp4(Buffer.from('not a video at all, just some bytes')), { durationMs: null, width: null, height: null })
    // A box claiming to be longer than the file: stop, do not read past the end.
    const lying = Buffer.alloc(16)
    lying.writeUInt32BE(9999, 0)
    lying.write('moov', 4, 'latin1')
    assert.deepEqual(readMp4(lying), { durationMs: null, width: null, height: null })
  })
})
