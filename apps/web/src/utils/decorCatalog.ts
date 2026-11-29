import type { DecorSlotDefinition, MountSurface } from '@venue/shared'
import { STANDARD_SLOTS } from '@venue/shared'
import type { DecorColors, DecorDefinition, DecorSlotId } from '../types/venue'

/**
 * What the studio computes from a catalogue definition. Pure: the catalogue
 * itself comes from the API and lives in `useDecorCatalogStore`, so nothing
 * here holds a list — every function is handed the definition, or the
 * catalogue, it should read.
 */

/**
 * Whether a new placement may be made from this item. A deleted item still
 * renders wherever it was placed — that is what archiving is for — but is not
 * offered for placing again, by drop, by click or by any other path.
 */
export function isPlaceable(definition: DecorDefinition): boolean {
  return definition.archivedAt === null
}

/** Slot defaults as a full colour set, with house colours for any slot the list leaves out. */
export function colorsFromSlots(slots: readonly DecorSlotDefinition[]): DecorColors {
  const colors = Object.fromEntries(STANDARD_SLOTS.map((slot) => [slot.id, slot.defaultColor])) as DecorColors
  for (const slot of slots) colors[slot.id] = slot.defaultColor
  return colors
}

/** An item's own defaults, as the starting colours for a new placement. */
export function defaultDecorColors(definition: DecorDefinition): DecorColors {
  return colorsFromSlots(definition.slots)
}

/** Slot ids an item actually exposes, in catalogue order. */
export function slotsOf(definition: DecorDefinition): readonly DecorSlotId[] {
  return definition.slots.map((slot) => slot.id)
}

/**
 * Maps a mood board's text layer onto catalogue items.
 *
 * Boards that are pure imagery yield nothing here, which is fine — the whole
 * library stays browsable either way. This only promotes likely picks to the
 * top of the palette.
 */
export function suggestDecorFromText(catalogue: readonly DecorDefinition[], text: string): string[] {
  if (!text.trim()) return []
  const haystack = text.toLowerCase()
  return catalogue
    .filter((item) => item.keywords.some((keyword) => haystack.includes(keyword)))
    .map((item) => item.id)
}

export const MOUNT_LABEL: Readonly<Record<MountSurface, string>> = {
  floor: 'Floor',
  wall: 'Wall',
  ceiling: 'Ceiling',
}
