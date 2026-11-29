/** A decoded image data URL: the bytes, and what to call them in the bucket. */
export interface DecodedImage {
  readonly buffer: Buffer
  readonly contentType: string
  readonly extension: string
}

const IMAGE_DATA_URL = /^data:(image\/(png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/
const EXTENSIONS: Readonly<Record<string, string>> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }

/**
 * The browser renders thumbnails and previews and sends them as data URLs;
 * the bucket wants bytes and a content type. Null for anything that is not
 * an image data URL — including a URL that already points at the bucket —
 * so callers can tell "store this" from "leave this".
 */
export function decodeImageDataUrl(value: string | null | undefined): DecodedImage | null {
  if (!value) return null
  const match = IMAGE_DATA_URL.exec(value)
  if (!match) return null
  const contentType = match[1] as string
  const buffer = Buffer.from(match[3] as string, 'base64')
  if (buffer.length === 0) return null
  return { buffer, contentType, extension: EXTENSIONS[contentType] as string }
}
