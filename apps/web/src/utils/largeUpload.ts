import { isMobileViewport } from '../hooks/useBreakpoint'

/**
 * Roughly where a PDF stops being comfortable on a phone. Both parsers read
 * the whole file into memory and rasterise a page beside it, in the same tab
 * as the venue, so the peak is several times the file itself.
 */
const LARGE_PDF_BYTES = 10 * 1024 * 1024

/**
 * A sentence to show beside a large upload on a phone, or null when there is
 * nothing to say.
 *
 * A warning rather than a refusal: the parse usually succeeds, and the person
 * who exported a 30 MB plan has no smaller copy to hand. What they need is to
 * know why the tab might die, and that a laptop will not have the problem —
 * being told "no" would just leave them stuck.
 */
export function largePdfWarning(file: File): string | null {
  if (!isMobileViewport() || file.size <= LARGE_PDF_BYTES) return null
  return `This PDF is ${(file.size / 1024 / 1024).toFixed(0)} MB. Reading it on a phone may be slow, or the browser may give up; if it does, try it on a computer.`
}
