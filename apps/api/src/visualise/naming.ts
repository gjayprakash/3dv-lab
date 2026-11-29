import type { EventFunction } from '@venue/shared'

/**
 * What a venue is called before anyone names it.
 *
 * A canvas is created before its function is known — the upload happens first
 * and the function is chosen on the canvas page — so a name derived once at
 * upload would make every venue "Reception" forever. Instead the name is
 * derived from the function *and re-derived when the function changes*, for as
 * long as `nameAuto` says nobody has typed their own. That is what makes the
 * obvious thing true: set a venue to Sangeet and the card says Sangeet.
 *
 * Both functions here are pure, because the interesting behaviour is the
 * de-duplication and the follow rule, and neither should need a database to
 * test.
 */

/** "Venue" rather than "Other": a folder of venues should not contain an "Other". */
const UNNAMED = 'Venue'

/** `reception` → `Reception`. The catch-all has no name worth showing. */
export function venueNameFor(eventFunction: EventFunction): string {
  if (eventFunction === 'other') return UNNAMED
  return eventFunction.charAt(0).toUpperCase() + eventFunction.slice(1)
}

/**
 * `base`, or the first of "base 2", "base 3", … that no sibling has taken.
 *
 * Used for venues within a wedding and for the weddings themselves, which is
 * why it knows nothing about either.
 *
 * Compared trimmed and case-insensitively, because "reception" and "Reception"
 * are the same name to a person looking at a list. Two simultaneous creates can
 * still both land on "Reception"; that is deliberately allowed rather than
 * guarded with a unique index, which would turn a harmless collision into an
 * error the user cannot act on.
 */
export function uniqueVenueName(base: string, taken: readonly string[]): string {
  const used = new Set(taken.map((name) => name.trim().toLowerCase()))
  if (!used.has(base.trim().toLowerCase())) return base
  for (let suffix = 2; suffix < 1000; suffix += 1) {
    const candidate = `${base} ${suffix}`
    if (!used.has(candidate.toLowerCase())) return candidate
  }
  return base
}

/**
 * The name a new venue gets: what the uploader typed, else the function's
 * label — de-duplicated within the wedding it is being filed into.
 *
 * Deliberately not the photo's file name. An earlier version kept file names
 * that "looked deliberate", which let "hall-bare.jpg" become a venue called
 * "hall bare" and quietly stopped the name following the function — the whole
 * behaviour this exists to provide. A heuristic guessing at whether a file
 * name was meant as a venue name is guessing; the function is known.
 *
 * `auto` is what goes in the `nameAuto` column: true only when the name came
 * from the function, which is the only case where it may change again by
 * itself.
 */
export function nameForNewVenue(input: {
  readonly given: string | undefined
  readonly eventFunction: EventFunction
  readonly taken: readonly string[]
}): { readonly name: string; readonly auto: boolean } {
  const typed = input.given?.trim()
  if (typed) return { name: uniqueVenueName(typed, input.taken), auto: false }
  return { name: uniqueVenueName(venueNameFor(input.eventFunction), input.taken), auto: true }
}
