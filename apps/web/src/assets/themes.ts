import type { Swatch } from '../types/venue'

/**
 * Built-in wedding palettes, used until a mood board is uploaded.
 *
 * Each is a real styling direction rather than an arbitrary colour ramp, and
 * every palette is ordered the same way — neutrals first, then the accent — so
 * swatch position means roughly the same thing whichever theme is active.
 *
 * Once a mood board is loaded its extracted palette replaces these entirely:
 * the point of uploading a board is that it, not a preset, drives the room.
 */
export interface WeddingTheme {
  readonly id: string
  readonly name: string
  readonly description: string
  readonly swatches: readonly Swatch[]
}

/** Equal weighting: a preset has no pixel statistics behind it. */
function palette(...hexes: readonly string[]): Swatch[] {
  return hexes.map((hex) => ({ hex, weight: 1 / hexes.length }))
}

export const WEDDING_THEMES: readonly WeddingTheme[] = [
  {
    id: 'classic-gold',
    name: 'Classic Gold & Ivory',
    description: 'Ballroom formal — ivory linen, antique gold, warm candlelight',
    swatches: palette('#f6f1e8', '#efe4cf', '#d9c8a9', '#c9a227', '#a8842c', '#8a6a3d', '#5c5348', '#2e2a24'),
  },
  {
    id: 'blush-romance',
    name: 'Blush Romance',
    description: 'Soft and romantic — blush, dusty rose, champagne',
    swatches: palette('#faf0ec', '#f3d9d2', '#e2b3a9', '#cf8f86', '#b8676a', '#d9c8a9', '#8a6f6a', '#4a3b39'),
  },
  {
    id: 'emerald-botanical',
    name: 'Emerald Botanical',
    description: 'Greenery-led — eucalyptus, deep emerald, cream',
    swatches: palette('#f1efe6', '#d7ddcd', '#a8bba0', '#7fa88a', '#4f7f63', '#2f6f6a', '#3c4a3f', '#1e2a22'),
  },
  {
    id: 'dusty-blue',
    name: 'Dusty Blue & Silver',
    description: 'Cool and airy — powder blue, slate, brushed silver',
    swatches: palette('#f2f5f8', '#dce6ef', '#b1c1ce', '#8aa1b8', '#6f8fbf', '#5a6b7d', '#c9c4bb', '#2c3540'),
  },
  {
    id: 'terracotta-desert',
    name: 'Terracotta Desert',
    description: 'Warm and earthy — clay, rust, sand, olive',
    swatches: palette('#f4ead9', '#e3c9a8', '#d98a6a', '#c26a4e', '#9c4a32', '#8a8a5c', '#6b5644', '#38291f'),
  },
  {
    id: 'plum-luxe',
    name: 'Plum & Champagne',
    description: 'Evening drama — deep plum, mulberry, champagne highlights',
    swatches: palette('#f3ece1', '#dcc9b6', '#b98bbd', '#8a5a80', '#5e3555', '#3a2338', '#c9a227', '#221a24'),
  },
  {
    id: 'monochrome-modern',
    name: 'Monochrome Modern',
    description: 'Minimal and architectural — white, graphite, black, chrome',
    swatches: palette('#ffffff', '#f0f0f0', '#d4d4d4', '#9a9a9a', '#5e5e5e', '#333333', '#141414', '#c9c4bb'),
  },
]

export const DEFAULT_THEME_ID = 'classic-gold'

export function getTheme(themeId: string): WeddingTheme | undefined {
  return WEDDING_THEMES.find((theme) => theme.id === themeId)
}
