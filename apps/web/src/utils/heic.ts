/**
 * A phone photo, turned into something the browser will draw.
 *
 * No browser renders HEIC, so a preview of one has to be decoded by hand.
 * This uses the very same decoder the server uses for the upload — the
 * WebAssembly build of libheif that `heic-decode` wraps — so the two agree:
 * a file the server will accept is a file this can show. The earlier
 * browser decoder bundled an old libheif that failed on real iPhone shots
 * (10-bit HDR, multi-image containers), while the server read them fine,
 * which is exactly the disagreement worth refusing to have.
 *
 * Imported here and nowhere else, dynamically, so the two-megabyte decoder
 * is fetched only the first time someone picks a HEIC.
 */

/** The wrapper libheif ships beside its Emscripten module. Untyped upstream; this is the slice used here. */
interface HeifImage {
  get_width(): number
  get_height(): number
  display(target: { data: Uint8ClampedArray<ArrayBuffer>; width: number; height: number }, done: (out: { data: Uint8ClampedArray<ArrayBuffer> } | null) => void): void
  free(): void
}

interface HeifDecoder {
  decode(bytes: Uint8Array): HeifImage[]
  decoder: { delete(): void }
}

interface Libheif {
  HeifDecoder: new () => HeifDecoder
  ready?: Promise<unknown>
}

/** Whether a file is a phone photo the browser will refuse to draw. Type and name both, because they disagree in practice. */
export function looksHeic(file: File): boolean {
  return /hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name)
}

/**
 * The first image in the container, as a JPEG blob.
 *
 * The first, because an iPhone HEIC can hold several — a burst, a depth map,
 * an HDR gain map — and the first is the photograph. Everything the decoder
 * allocated is freed whether or not it succeeded; WebAssembly memory does
 * not garbage-collect itself.
 */
export async function heicToJpeg(file: File, quality = 0.85): Promise<Blob> {
  const { default: factory } = await import('libheif-js/libheif-wasm/libheif-bundle.mjs')
  const libheif = (await factory()) as Libheif
  await libheif.ready

  const decoder = new libheif.HeifDecoder()
  const images = decoder.decode(new Uint8Array(await file.arrayBuffer()))
  try {
    const image = images[0]
    if (!image) throw new Error('The file holds no image.')
    const width = image.get_width()
    const height = image.get_height()
    const pixels = await new Promise<Uint8ClampedArray<ArrayBuffer>>((resolve, reject) => {
      image.display({ data: new Uint8ClampedArray(width * height * 4), width, height }, (out) => {
        if (out) resolve(out.data)
        else reject(new Error('The decoder could not render the image.'))
      })
    })

    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('No 2D canvas available.')
    context.putImageData(new ImageData(pixels, width, height), 0, 0)
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The canvas produced no image.'))), 'image/jpeg', quality)
    })
  } finally {
    for (const image of images) image.free()
    decoder.decoder.delete()
  }
}
