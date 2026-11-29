/**
 * Where to put a card so it never covers the thing it edits.
 *
 * The old anchor floated the card a fixed distance above the object in *world*
 * space. That only reads as "above" when the camera is near eye level: seen
 * from overhead, world up projects to almost no screen offset at all and the
 * card lands squarely on the piece. Laying out a venue is done from overhead,
 * so the card covered the object nearly all of the time, and covered a short
 * piece like a chair completely.
 *
 * So the decision is made in the space the problem lives in. Everything below
 * is screen pixels, origin top-left, and none of it knows about three.js —
 * which is what makes "the card never overlaps the object" a thing a test can
 * assert rather than a thing a screenshot can suggest.
 */

export interface ScreenRect {
  readonly minX: number
  readonly minY: number
  readonly maxX: number
  readonly maxY: number
}

/** Where the card ended up, relative to the object. */
export type AnchorSide = 'right' | 'left' | 'above' | 'below' | 'edge'

export interface Anchor {
  /** Centre of the card, in screen pixels. */
  readonly x: number
  readonly y: number
  readonly side: AnchorSide
  /** True when the card had to be pinned to an edge and needs a leader line. */
  readonly leader: boolean
}

export interface Size {
  readonly width: number
  readonly height: number
}

/** Clear air between the card and the object. */
export const GAP_PX = 18
/** The card is kept this far inside the viewport. */
const MARGIN_PX = 8

function clamp(value: number, low: number, high: number): number {
  return low > high ? (low + high) / 2 : Math.min(high, Math.max(low, value))
}

function overlaps(a: ScreenRect, b: ScreenRect): boolean {
  return a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY
}

/** The rectangle a card of this size would occupy, centred on a point. */
export function cardRect(x: number, y: number, card: Size): ScreenRect {
  return {
    minX: x - card.width / 2,
    minY: y - card.height / 2,
    maxX: x + card.width / 2,
    maxY: y + card.height / 2,
  }
}

/**
 * The four candidate placements, in the order a reader's eye expects them.
 *
 * Right first because a card to the right of a thing is the convention every
 * context menu follows, and because a venue is laid out left to right. Above
 * and below come last: they are the ones most likely to sit over another
 * piece in a dense hall, since furniture crowds along the depth axis.
 */
function candidates(rect: ScreenRect, card: Size, gap: number): Record<Exclude<AnchorSide, 'edge'>, { x: number; y: number }> {
  const midX = (rect.minX + rect.maxX) / 2
  const midY = (rect.minY + rect.maxY) / 2
  return {
    right: { x: rect.maxX + gap + card.width / 2, y: midY },
    left: { x: rect.minX - gap - card.width / 2, y: midY },
    above: { x: midX, y: rect.minY - gap - card.height / 2 },
    below: { x: midX, y: rect.maxY + gap + card.height / 2 },
  }
}

const ORDER: readonly Exclude<AnchorSide, 'edge'>[] = ['right', 'left', 'above', 'below']

/**
 * Picks a side, and sticks with it.
 *
 * `previous` is the whole of the hysteresis: a side that still fits is kept,
 * however marginally, so orbiting past the point where "right" becomes
 * fractionally worse than "left" does not make the card jump. Only a side that
 * has actually stopped fitting is abandoned, which is a condition that cannot
 * oscillate under a smooth camera move.
 */
export function anchorFor(
  /** The object's screen-space bounding rectangle. */
  rect: ScreenRect,
  card: Size,
  viewport: Size,
  previous: AnchorSide | null = null,
  gap: number = GAP_PX,
): Anchor {
  const options = candidates(rect, card, gap)

  const fits = (side: Exclude<AnchorSide, 'edge'>): boolean => {
    const at = options[side]
    const box = cardRect(at.x, at.y, card)
    return (
      box.minX >= MARGIN_PX &&
      box.minY >= MARGIN_PX &&
      box.maxX <= viewport.width - MARGIN_PX &&
      box.maxY <= viewport.height - MARGIN_PX &&
      !overlaps(box, rect)
    )
  }

  const order = previous && previous !== 'edge' && fits(previous) ? [previous] : ORDER
  for (const side of order) {
    if (!fits(side)) continue
    const at = options[side]
    return { x: at.x, y: at.y, side, leader: false }
  }

  // Nothing fits: the object fills the view. Pin to whichever viewport edge
  // has the most clear space, and draw a leader back to the object.
  const clear = {
    right: viewport.width - rect.maxX,
    left: rect.minX,
    above: rect.minY,
    below: viewport.height - rect.maxY,
  }
  const best = ORDER.reduce((a, b) => (clear[b] > clear[a] ? b : a))
  const lowX = MARGIN_PX + card.width / 2
  const highX = viewport.width - MARGIN_PX - card.width / 2
  const lowY = MARGIN_PX + card.height / 2
  const highY = viewport.height - MARGIN_PX - card.height / 2
  const midX = clamp((rect.minX + rect.maxX) / 2, lowX, highX)
  const midY = clamp((rect.minY + rect.maxY) / 2, lowY, highY)
  const pinned =
    best === 'right' ? { x: highX, y: midY }
    : best === 'left' ? { x: lowX, y: midY }
    : best === 'above' ? { x: midX, y: lowY }
    : { x: midX, y: highY }
  return { ...pinned, side: 'edge', leader: true }
}
