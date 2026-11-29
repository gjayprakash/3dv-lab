import { BadRequestException } from '@nestjs/common'
import { presetById, type HousePreset } from '@venue/shared'
import type { BriefInputs } from './brief'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type ResolvedTheme =
  | { readonly kind: 'board'; readonly moodBoardId: string }
  | { readonly kind: 'preset'; readonly preset: HousePreset }

/**
 * What a `themeId` names.
 *
 * The URL carries one string for both kinds of theme, and the shape says
 * which: a house preset is a slug from the shared list, a mood board is a
 * uuid. Whether that board exists and is the caller's is the service's to
 * check against the database; this only reads the id.
 */
export function resolveTheme(themeId: string): ResolvedTheme {
  const preset = presetById(themeId)
  if (preset) return { kind: 'preset', preset }
  if (UUID.test(themeId)) return { kind: 'board', moodBoardId: themeId.toLowerCase() }
  throw new BadRequestException('Pick a theme: one of your mood boards, or a house preset.')
}

/**
 * A preset as the stylist reads a board.
 *
 * A board gives the stylist a page to look at and the objects the scanner
 * found on it; a preset has neither, so its pieces stand in for the objects
 * and its one sentence of direction stands in for the page.
 */
export function presetBoard(preset: HousePreset): NonNullable<BriefInputs['board']> {
  return {
    name: preset.name,
    previewUrl: null,
    palette: preset.palette,
    // A preset's pieces have no cut-outs, so their ids are made from their names; the brief still promises or excuses each.
    objects: preset.pieces.map((label) => ({ id: `preset:${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, label, category: 'preset', kind: 'item' as const, colors: [], note: null })),
    direction: preset.direction,
  }
}
