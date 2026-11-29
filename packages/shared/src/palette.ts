import type { Swatch } from './index'

/**
 * The colours a picture is made of, as the theme reads them.
 *
 * One algorithm for the browser at upload and the server after a scan, so a
 * board's palette is the same wherever it was measured. Pixels are bucketed
 * at sixteen levels a channel, every third one sampled; the most populous
 * buckets are taken in turn, skipping any within a perceptual distance of
 * one already chosen, so the answer is not eight shades of one beige. A
 * first pass drops paper-white, near-black and washed-out grey — on a
 * collage those are background — and a deliberately monochrome board gets a
 * second pass that keeps them, because a greyscale palette is a real answer.
 */
export interface PixelSource {
  /** Interleaved channel bytes, row by row. */
  readonly data: ArrayLike<number>
  /** 3 for RGB, 4 for RGBA; an RGBA pixel under half opaque is skipped. */
  readonly channels: 3 | 4
}

/** Bits of precision kept per channel when bucketing. 4 bits = 16 levels. */
const QUANT_BITS = 4
const QUANT_SHIFT = 8 - QUANT_BITS
/** Sample every Nth pixel; a mood board's palette is not in the fine detail. */
const SAMPLE_STRIDE = 3
/** Minimum perceptual separation between two returned swatches. */
const MIN_SWATCH_DISTANCE = 42

interface Bucket {
  count: number
  r: number
  g: number
  b: number
}

export function paletteFromPixels(sources: readonly PixelSource[], paletteSize = 8): Swatch[] {
  const collect = (strict: boolean): Swatch[] => {
    const buckets = new Map<number, Bucket>()
    let sampled = 0
    for (const source of sources) {
      const { data, channels } = source
      for (let i = 0; i + channels <= data.length; i += channels * SAMPLE_STRIDE) {
        if (channels === 4 && (data[i + 3] ?? 0) < 128) continue
        const r = data[i] ?? 0
        const g = data[i + 1] ?? 0
        const b = data[i + 2] ?? 0
        if (strict) {
          const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b
          if (luminance > 242) continue // paper
          if (luminance < 14) continue // ink / shadow
          if (saturationOf(r, g, b) < 0.12 && luminance > 190) continue // washed-out grey
        }
        const key = ((r >> QUANT_SHIFT) << (QUANT_BITS * 2)) | ((g >> QUANT_SHIFT) << QUANT_BITS) | (b >> QUANT_SHIFT)
        const bucket = buckets.get(key)
        if (bucket) {
          bucket.count += 1
          bucket.r += r
          bucket.g += g
          bucket.b += b
        } else {
          buckets.set(key, { count: 1, r, g, b })
        }
        sampled += 1
      }
    }
    if (sampled === 0) return []

    // Average each bucket back to a real colour, then rank by population.
    const ranked = [...buckets.values()]
      .map((bucket) => ({ count: bucket.count, r: bucket.r / bucket.count, g: bucket.g / bucket.count, b: bucket.b / bucket.count }))
      .sort((a, b) => b.count - a.count)

    // Greedy spread: the most common colour not already represented.
    const chosen: Bucket[] = []
    for (const candidate of ranked) {
      if (chosen.length >= paletteSize) break
      if (!chosen.some((picked) => colorDistance(picked, candidate) < MIN_SWATCH_DISTANCE)) chosen.push(candidate)
    }
    const total = chosen.reduce((sum, bucket) => sum + bucket.count, 0)
    return chosen.map((bucket) => ({ hex: toHex(bucket.r, bucket.g, bucket.b), weight: total > 0 ? bucket.count / total : 0 }))
  }

  const strict = collect(true)
  return strict.length >= 3 ? strict : collect(false)
}

function toHex(r: number, g: number, b: number): string {
  const part = (value: number): string => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, '0')
  return `#${part(r)}${part(g)}${part(b)}`
}

/**
 * "Redmean" colour distance — a cheap approximation of perceptual difference
 * that is markedly better than raw RGB Euclidean at separating swatches the
 * eye reads as distinct.
 */
function colorDistance(a: Bucket, b: Bucket): number {
  const rMean = (a.r + b.r) / 2
  const dr = a.r - b.r
  const dg = a.g - b.g
  const db = a.b - b.b
  return Math.sqrt((2 + rMean / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rMean) / 256) * db * db)
}

function saturationOf(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  return max === 0 ? 0 : (max - min) / max
}
