import type { StyleSource, VisualisationSummary } from '@venue/shared'
import { latestRunFor } from '@venue/shared'

/**
 * The Reference | Moodboard control's rules: what the URL carries for each
 * source, which run a source shows, and when Generate has something to send.
 * Kept out of the page so the state machine can be checked without a router.
 */

/**
 * The `themeId` the URL should carry. Boards drive the look through the URL,
 * so a canvas can be linked with its theme; a reference photo lives on the
 * canvas and the parameter is dropped. Switching back to boards restores the
 * last theme the canvas was dressed in, so the rail is not left blank.
 */
export function themeParamFor(source: StyleSource, themeId: string | null, runs: readonly VisualisationSummary[]): string | null {
  if (source === 'reference') return null
  return themeId ?? runs.find((run) => run.themeId !== null)?.themeId ?? null
}

/** The run the frame shows for a source: the theme's newest, or the newest reference run. */
export function activeRunFor<T extends VisualisationSummary>(runs: readonly T[], source: StyleSource, themeId: string | null): T | null {
  if (source === 'reference') return latestRunFor(runs, null)
  return themeId ? latestRunFor(runs, themeId) : null
}

/** Generate has something to send: a theme, or a reference photo already on the canvas. */
export function hasSource(source: StyleSource, referenceUrl: string | null, themeId: string | null): boolean {
  return source === 'reference' ? referenceUrl !== null : themeId !== null
}

/** The line under the control, in our words. */
export function helperText(source: StyleSource): string {
  return source === 'reference'
    ? 'Upload one photo of the look you want — we take its palette and its finish.'
    : 'Pick a mood board — we read its palette and the pieces on it.'
}

export const SOURCE_OPTIONS: readonly { readonly id: StyleSource; readonly label: string }[] = [
  { id: 'reference', label: 'Reference' },
  { id: 'moodboard', label: 'Moodboard' },
]
