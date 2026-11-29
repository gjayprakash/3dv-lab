/**
 * Sending a look to someone, in the words and links the chat apps want.
 *
 * The render already lives at a public, unguessable storage URL, so sharing
 * one costs nothing and generates nothing: there is no call to make. What is
 * worth getting right is the sentence that travels with it. A link arriving
 * on its own says nothing about whose wedding it is or what it was dressed
 * as, and the person receiving it is usually the couple, not the planner.
 *
 * The functions are pure so the wording can be tested without a browser. The
 * two browser-facing decisions, native sheet or WhatsApp tab and file or
 * link, are `canShareLink` and `canShareFile`.
 */

/** Everything the sentence needs. `wedding` and `theme` are absent often enough to be optional. */
export interface ShareSubject {
  /** The venue's display name, e.g. "Palm Lawn" or "Haldi". */
  readonly venue: string
  /** The wedding this venue belongs to, or null when it is unfiled. */
  readonly wedding: string | null
  /** The theme it was dressed as, or null when the look came from a reference photo. */
  readonly theme: string | null
  /**
   * Said out loud, because a film and a picture are different things to be
   * handed in a chat, and the recipient decides whether to tap on that.
   */
  readonly kind: 'look' | 'walkthrough'
}

/**
 * The line that goes with the picture.
 *
 * Built to read as something a person would type, because it arrives in a
 * chat rather than an inbox. Every part is optional except the venue, and a
 * missing part is left out rather than replaced with a placeholder: "Palm
 * Lawn for , dressed as ." is worse than saying less.
 */
export function shareText({ venue, wedding, theme, kind }: ShareSubject): string {
  const where = wedding ? `${venue} for ${wedding}` : venue
  const head = kind === 'walkthrough' ? `A walkthrough of ${where}` : where
  return theme ? `${head}, dressed as ${theme}.` : `${head}.`
}

/**
 * A link that opens WhatsApp ready to send, on the desktop app, the web
 * client or the phone, whichever the machine has.
 *
 * `wa.me` with no number opens the contact picker, which is what sharing
 * means here: the sender chooses who gets it.
 *
 * The link travels alone. It unfurls into a card carrying the venue, the
 * wedding and the theme, so a sentence beside it would only repeat the card
 * — and a sentence beside a link is what broke this: handed `text` and `url`
 * separately, some share targets join them as `url text`, welding the words
 * onto the address into something that resolves to nothing and looks fine to
 * whoever sent it. Nothing to join, nothing to weld.
 */
export function whatsappHref(url: string): string {
  return `https://wa.me/?text=${encodeURIComponent(url)}`
}

/**
 * Whether the browser can hand this off to the operating system's own share
 * sheet, where WhatsApp sits beside Messages, Mail and everything else the
 * person has installed.
 *
 * Phones can; most desktop browsers cannot, and Firefox never does. The
 * caller falls back to opening WhatsApp directly, which is the one target
 * this feature is actually about.
 *
 * `navigator.share` must be called inside the click that asked for it, so a
 * caller must not await anything before reaching it.
 */
export function canShareLink(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.share === 'function'
}

/**
 * Whether this browser can put a file into the share sheet, rather than a
 * link to one.
 *
 * Asked with a real, tiny file, because `canShare` answers on the payload
 * and not on the feature: a browser that supports files may still refuse a
 * particular type. Phones say yes, most desktops say no, and a desktop that
 * says yes is welcome to.
 */
export function canShareFile(): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.canShare !== 'function' || typeof navigator.share !== 'function') return false
  try {
    return navigator.canShare({ files: [new File([new Uint8Array(1)], 'probe.jpg', { type: 'image/jpeg' })] })
  } catch {
    return false
  }
}
