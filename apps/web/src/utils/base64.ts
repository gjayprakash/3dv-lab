/**
 * Base64 of a file's bytes, without a data-URL prefix.
 *
 * Chunked rather than `String.fromCharCode(...bytes)`: spreading a
 * multi-megabyte array into arguments overflows the call stack.
 *
 * Both libraries archive their source PDF this way, so the upload stays a
 * single JSON create — the derived data and the file land together or not at
 * all, which a separate multipart leg could not promise.
 */
export async function fileToBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  const CHUNK = 0x8000
  let binary = ''
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(binary)
}
