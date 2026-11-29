/**
 * The browser bundle of libheif ships no types for its entry point: the
 * `.d.ts` beside it describes the raw Emscripten layer, not the wrapper
 * this app calls. This declares only what is imported — a factory that
 * resolves to the module — and `utils/heic.ts` narrows the result to the
 * handful of methods it actually uses.
 */
declare module 'libheif-js/libheif-wasm/libheif-bundle.mjs' {
  export default function libheifFactory(options?: Record<string, unknown>): Promise<unknown>
}
