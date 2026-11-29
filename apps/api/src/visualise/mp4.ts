/**
 * The three numbers worth knowing about a finished film, read from the file
 * itself: how long it runs, and how big its frames are.
 *
 * An MP4 is a tree of boxes, each four bytes of length then four of name, and
 * the two that answer this are near the front: `mvhd` in the `moov` box
 * carries a timescale and a duration, and each `tkhd` carries a track's width
 * and height as 16.16 fixed-point numbers. Walking to them is about forty
 * lines, which is the whole reason this is here rather than `ffprobe`: the
 * alternative was a fifty-megabyte binary in the deployment image to read two
 * integers.
 *
 * Every read is bounds-checked and every field optional. A provider that
 * returns something unexpected leaves the columns null; it does not throw
 * away a video the user paid for.
 */
export interface Mp4Facts {
  readonly durationMs: number | null
  readonly width: number | null
  readonly height: number | null
}

export function readMp4(buffer: Buffer): Mp4Facts {
  const facts: { durationMs: number | null; width: number | null; height: number | null } = { durationMs: null, width: null, height: null }
  walk(buffer, 0, buffer.length, facts)
  return facts
}

/** Boxes that hold other boxes; everything else is skipped whole. */
const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'edts', 'udta'])

function walk(buffer: Buffer, start: number, end: number, facts: { durationMs: number | null; width: number | null; height: number | null }): void {
  let at = start
  // Eight bytes is the smallest a box can be: its own size and its name.
  while (at + 8 <= end) {
    const size = buffer.readUInt32BE(at)
    const name = buffer.toString('latin1', at + 4, at + 8)
    // A size of zero means "to the end of the file"; one means the real size is the next eight bytes.
    const length = size === 0 ? end - at : size === 1 ? Number(buffer.readBigUInt64BE(at + 8)) : size
    if (length < 8 || at + length > end) return
    const body = at + (size === 1 ? 16 : 8)

    if (name === 'mvhd') readMvhd(buffer, body, at + length, facts)
    else if (name === 'tkhd') readTkhd(buffer, body, at + length, facts)
    else if (CONTAINERS.has(name)) walk(buffer, body, at + length, facts)

    at += length
  }
}

/** The movie header: a timescale, and a duration counted in it. */
function readMvhd(buffer: Buffer, start: number, end: number, facts: { durationMs: number | null }): void {
  if (start + 4 > end) return
  const version = buffer.readUInt8(start)
  // version 0 stores 32-bit times, version 1 stores 64-bit; both sit after four bytes of version and flags.
  const at = start + 4
  if (version === 1) {
    if (at + 28 > end) return
    const timescale = buffer.readUInt32BE(at + 16)
    const duration = Number(buffer.readBigUInt64BE(at + 20))
    if (timescale > 0) facts.durationMs = Math.round((duration / timescale) * 1000)
    return
  }
  if (at + 16 > end) return
  const timescale = buffer.readUInt32BE(at + 8)
  const duration = buffer.readUInt32BE(at + 12)
  if (timescale > 0) facts.durationMs = Math.round((duration / timescale) * 1000)
}

/**
 * A track header, for its frame size. The first track with a size is the
 * picture — an audio track's width and height are zero, which is exactly how
 * it is skipped.
 */
function readTkhd(buffer: Buffer, start: number, end: number, facts: { width: number | null; height: number | null }): void {
  if (facts.width !== null) return
  if (start + 4 > end) return
  const version = buffer.readUInt8(start)
  // After the version and flags: the times, track id and duration (32 bytes
  // in version 1, 20 in version 0), then 8 reserved, then layer, alternate
  // group, volume and 2 more reserved, then the 36-byte display matrix — and
  // then width and height, as 16.16 fixed point.
  const sizeAt = start + 4 + (version === 1 ? 32 : 20) + 8 + 8 + 36
  if (sizeAt + 8 > end) return
  const width = Math.round(buffer.readUInt32BE(sizeAt) / 65536)
  const height = Math.round(buffer.readUInt32BE(sizeAt + 4) / 65536)
  if (width > 0 && height > 0) {
    facts.width = width
    facts.height = height
  }
}
