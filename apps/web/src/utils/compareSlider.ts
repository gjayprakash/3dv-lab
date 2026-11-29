import type { BaseImage } from '@venue/shared'

/**
 * The before/after slider's arithmetic, kept out of the component so the
 * clamping, the keyboard steps and the words a screen reader hears can be
 * checked without a pointer or a DOM.
 */

/** An arrow key moves the divider this much; with Shift, five times as far. */
const STEP = 0.02
const BIG_STEP = 0.1

export function clampFraction(fraction: number): number {
  if (!Number.isFinite(fraction)) return 0.5
  return Math.min(1, Math.max(0, fraction))
}

/** Where a pointer is, as a fraction of the frame's width. */
export function fractionFromPointer(clientX: number, rect: { readonly left: number; readonly width: number }): number {
  if (rect.width <= 0) return 0.5
  return clampFraction((clientX - rect.left) / rect.width)
}

/** The divider after a key press, or null for a key the slider does not own. */
export function stepFraction(fraction: number, key: string, shift: boolean): number | null {
  const step = shift ? BIG_STEP : STEP
  switch (key) {
    case 'ArrowLeft':
    case 'ArrowDown':
      return clampFraction(fraction - step)
    case 'ArrowRight':
    case 'ArrowUp':
      return clampFraction(fraction + step)
    case 'Home':
      return 0
    case 'End':
      return 1
    default:
      return null
  }
}

/** Which two pictures the slider is between. */
export type ComparePair = 'original-result' | 'cleaned-result' | 'original-cleaned'

/** Left of the divider, right of the divider. */
export function pairLabels(pair: ComparePair): readonly [string, string] {
  switch (pair) {
    case 'original-result':
      return ['Original', 'Dressed']
    case 'cleaned-result':
      return ['Cleaned', 'Dressed']
    case 'original-cleaned':
      return ['Original', 'Cleaned']
  }
}

/** "48% Original · 52% Dressed" — what a screen reader says for the handle. */
export function valueText(fraction: number, [left, right]: readonly [string, string]): string {
  const percent = Math.round(clampFraction(fraction) * 100)
  return `${percent}% ${left} · ${100 - percent}% ${right}`
}

/**
 * The pair a frame can show: a result against its base when there is one,
 * the cleaned room against the original when that is all there is, and
 * nothing to compare otherwise.
 */
export function pairFor(hasResult: boolean, base: BaseImage, hasCleaned: boolean): ComparePair | null {
  if (hasResult) return base === 'cleaned' && hasCleaned ? 'cleaned-result' : 'original-result'
  if (hasCleaned) return 'original-cleaned'
  return null
}
