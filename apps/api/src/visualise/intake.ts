import { BadRequestException, UnsupportedMediaTypeException } from '@nestjs/common'
import sharp from 'sharp'
import { VISUALISE_MAX_PIXELS } from '@venue/shared'

/** What multer hands over for one part of a multipart request; typed here so the API needs no types package for it. */
export interface UploadedPart {
  readonly fieldname: string
  readonly originalname: string
  readonly mimetype: string
  readonly size: number
  readonly buffer: Buffer
}

/** A photo as it is stored: upright, no bigger than the models want, one format. */
export interface PreparedImage {
  readonly buffer: Buffer
  readonly width: number
  readonly height: number
  readonly contentType: 'image/jpeg'
  readonly extension: 'jpg'
}

/** Good enough for an image model and for a phone screen; small enough to upload from a lawn. */
const JPEG_QUALITY = 88

/**
 * Turns whatever a phone or a desktop uploaded into the one shape everything
 * downstream reads.
 *
 * The type is read from the bytes, not from the client's `mimetype`, which is
 * whatever the browser guessed from the file name. EXIF orientation is baked
 * in, because an image model has no idea a photo is sideways and a mandap
 * painted onto a rotated ceiling is not a bug anyone should have to explain.
 * Anything over `maxPixels` is brought down: the models take one to two
 * megapixels and everything above that is upload time and bucket space. A
 * cover picture passes a far smaller cap, because it is only ever a card.
 *
 * HEIC arrives from every iPhone that has not been told otherwise, so it is
 * decoded rather than refused. `sharp` cannot: its prebuilt libheif carries
 * no HEVC decoder, only AVIF, which is a licensing decision upstream and not
 * something configuration reaches. So HEIC is turned into JPEG first, by a
 * WebAssembly decoder, and the rest of this function never learns it was
 * ever anything else.
 *
 * That decode is the expensive path — a second or two of CPU and a large
 * buffer for a 12 MP photo — so it runs only when the bytes actually say
 * HEIC. A JPEG upload never touches it.
 */
export async function prepareImage(
  part: UploadedPart,
  purpose: 'venue' | 'reference' | 'cover',
  maxPixels: number = VISUALISE_MAX_PIXELS,
): Promise<PreparedImage> {
  const kind = sniff(part.buffer)
  if (kind === null) {
    throw new BadRequestException(`The ${purpose} photo must be a JPEG, PNG, WebP or HEIC image.`)
  }
  const bytes = kind === 'heic' ? await fromHeic(part.buffer, purpose) : part.buffer

  let image = sharp(bytes, { failOn: 'none' }).rotate()
  const meta = await image.metadata()
  if (!meta.width || !meta.height) throw new BadRequestException(`The ${purpose} photo could not be read as an image.`)

  // Orientation swaps the axes; sharp's metadata is pre-rotation.
  const upright = (meta.orientation ?? 1) >= 5 ? { w: meta.height, h: meta.width } : { w: meta.width, h: meta.height }
  const pixels = upright.w * upright.h
  if (pixels > maxPixels) {
    const scale = Math.sqrt(maxPixels / pixels)
    image = image.resize({ width: Math.round(upright.w * scale), height: Math.round(upright.h * scale), fit: 'inside', withoutEnlargement: true })
  }
  const { data, info } = await image.jpeg({ quality: JPEG_QUALITY, mozjpeg: true }).toBuffer({ resolveWithObject: true })
  return { buffer: data, width: info.width, height: info.height, contentType: 'image/jpeg', extension: 'jpg' }
}

/**
 * An iPhone photo, as JPEG bytes sharp can read.
 *
 * Quality 100 on the way out because this is an intermediate: the real
 * compression happens once, at the end of `prepareImage`, and compressing
 * twice would show. Orientation is left alone here and baked in there, the
 * same as for any other upload.
 */
async function fromHeic(buffer: Buffer, purpose: string): Promise<Buffer> {
  try {
    const { default: convert } = await import('heic-convert')
    return Buffer.from(await convert({ buffer, format: 'JPEG', quality: 1 }))
  } catch (cause) {
    // A HEIC this decoder cannot read is still a photo the person wants to
    // use, so the message names the way out rather than the library.
    throw new UnsupportedMediaTypeException(
      `The ${purpose} photo could not be read. Export it as JPEG from the phone's share sheet, or turn off "High Efficiency" in the camera settings. (${cause instanceof Error ? cause.message : 'unknown error'})`,
    )
  }
}

/**
 * The container, from its first bytes.
 *
 * JPEG, PNG and WebP each announce themselves; an ISO base-media file (`ftyp`
 * at byte 4) with an HEIC/HEIF brand is a phone photo. `null` is anything
 * else — a PDF, a GLB, a text file with a `.jpg` name.
 */
export function sniff(bytes: Buffer): 'jpeg' | 'png' | 'webp' | 'heic' | null {
  if (bytes.length < 12) return null
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg'
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png'
  if (bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP') return 'webp'
  if (bytes.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = bytes.subarray(8, 12).toString('ascii')
    if (/^(heic|heix|hevc|hevx|heim|heis|hevm|hevs|mif1|msf1)$/.test(brand)) return 'heic'
  }
  return null
}
