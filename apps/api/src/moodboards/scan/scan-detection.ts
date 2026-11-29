import type { DecorCategory, DetectedPage, EstimatedSize, MountSurface, PageKind } from '@venue/shared'
import { DECOR_CATEGORIES, MOUNT_SURFACES, PAGE_KINDS, SCAN_MAX_COLORS, SCAN_SIZE_METRES } from '@venue/shared'
import { isRecord } from '../../common/json'

/**
 * Turning what a vision model said about a page into a piece worth keeping.
 *
 * The schema constrains shape, not meaning: a confidence can be 7, a size can
 * be a kilometre, a category can be a word the model invented. Nothing here
 * trusts a number it has not bounded, because every one of them becomes a
 * piece of furniture's real size. Anything unusable is dropped rather than
 * repaired into a guess.
 */

const CATEGORIES = new Set<string>(DECOR_CATEGORIES.map((entry) => entry.id))
const MOUNTS = new Set<string>(MOUNT_SURFACES)
const KINDS = new Set<string>(PAGE_KINDS)
const HEX = /^#[0-9a-fA-F]{6}$/

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value))
}

function numbers(value: unknown, count: number): number[] | null {
  if (!Array.isArray(value) || value.length !== count) return null
  const out: number[] = []
  for (const entry of value) {
    if (typeof entry !== 'number' || !Number.isFinite(entry)) return null
    out.push(entry)
  }
  return out
}

/** Metres, bounded to what a venue could hold. An absurd or missing size becomes zero, and the piece is kept without one. */
function sizeOf(value: unknown): EstimatedSize {
  const raw = numbers(value, 3)
  if (!raw) return [0, 0, 0]
  const [w = 0, d = 0, h = 0] = raw
  const bound = (n: number): number => (n > 0 ? clamp(n, SCAN_SIZE_METRES.min, SCAN_SIZE_METRES.max) : 0)
  return [bound(w), bound(d), bound(h)]
}

function coloursOf(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const out: string[] = []
  for (const entry of value) {
    if (typeof entry === 'string' && HEX.test(entry) && !out.includes(entry.toLowerCase())) out.push(entry.toLowerCase())
    if (out.length === SCAN_MAX_COLORS) break
  }
  return out
}

export interface SanitiseOptions {
  /** Below this the model is guessing, and the page is left out. */
  readonly minConfidence: number
}

/**
 * The one piece a page presents, or null when it presents none.
 *
 * Null is the ordinary answer for a cover, a colour palette or a page of
 * notes: a board has several, and they are not failures.
 */
export function sanitisePage(raw: unknown, options: SanitiseOptions): DetectedPage | null {
  if (!isRecord(raw)) return null
  if (raw['hasObject'] !== true) return null

  const label = typeof raw['label'] === 'string' ? raw['label'].trim().slice(0, 80) : ''
  if (label === '') return null

  // A name we do not have a shelf for is not a reason to throw the piece away:
  // a board of stages, canopies and walling has nothing to answer with but
  // `other`, and dropping those loses the whole board. The label is the piece;
  // the category is only how it files.
  const categoryRaw = raw['category']
  const category: DecorCategory =
    typeof categoryRaw === 'string' && CATEGORIES.has(categoryRaw) ? (categoryRaw as DecorCategory) : 'other'
  const mountRaw = raw['mount']
  const mount: MountSurface = typeof mountRaw === 'string' && MOUNTS.has(mountRaw) ? (mountRaw as MountSurface) : 'floor'

  const confidenceRaw = raw['confidence']
  const confidence = typeof confidenceRaw === 'number' && Number.isFinite(confidenceRaw) ? clamp(confidenceRaw, 0, 1) : 0
  if (confidence < options.minConfidence) return null

  // An unrecognised kind is treated as a scene: the cautious reading, since a
  // scene is the one that must not be mistaken for a single modellable piece.
  const kindRaw = raw['kind']
  const kind: PageKind = typeof kindRaw === 'string' && KINDS.has(kindRaw) ? (kindRaw as PageKind) : 'scene'
  const note = typeof raw['note'] === 'string' ? raw['note'].trim().slice(0, 200) : ''

  return {
    label,
    category,
    mount,
    kind,
    confidence,
    estimatedSize: sizeOf(raw['estimatedSize']),
    colors: coloursOf(raw['colors']),
    note: note === '' ? null : note,
  }
}

/**
 * What makes two pages the same piece.
 *
 * Boards repeat: the same chandelier is named on the page that specifies it
 * and again on every page it appears in. Comparing loosely — case, punctuation
 * and a trailing plural set aside — collapses those into one candidate, which
 * is what a user means by not wanting the same thing six times.
 */
export function dedupeKey(label: string): string {
  const words = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
  // Only a plural 's', never the 's' of "glass" or "brass".
  return words.map((word) => (word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word)).join(' ')
}

/**
 * How many pages of a board to scan.
 *
 * The whole document by default: a board's objects are as likely to be on page
 * forty as on page four, and scanning a prefix quietly hides the rest. Every
 * page is a paid vision call, so `max` stays available as a cost ceiling for a
 * deployment that wants one; null is no ceiling.
 */
export function pagesToScan(pageCount: number, max: number | null): number {
  if (!Number.isFinite(pageCount) || pageCount < 1) return 0
  const pages = Math.floor(pageCount)
  return max === null ? pages : Math.min(pages, Math.max(1, Math.floor(max)))
}
