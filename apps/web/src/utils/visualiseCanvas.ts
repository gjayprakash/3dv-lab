import type { LookCheck, MoodBoardSummary, VisualisationEstimate, VisualisationStatus, VisualisationSummary, VisualiseCanvasSummary, VisualiseFolderSummary } from '@venue/shared'
import { presetById } from '@venue/shared'
import { formatUsd } from './aiUsageFormat'

/**
 * The canvas screen's own rules, kept out of the components so they can be
 * tested without rendering anything: what a theme is called, which themes
 * already have a look, what the button says a run will cost, and what the
 * overlay says while it runs.
 */

/**
 * The estimate, in the AI pill's language: "4 looks · ≈ $0.06".
 *
 * A null price is said as "unpriced", never as free: the provider is not on
 * the list, and a run will still be billed.
 */
export function formatEstimate(estimate: VisualisationEstimate | null): string {
  if (!estimate) return '…'
  const looks = `${estimate.count} look${estimate.count === 1 ? '' : 's'}`
  if (!estimate.configured) return `${looks} · not configured`
  if (estimate.totalUsd === null) return `${looks} · unpriced`
  return `${looks} · ${formatUsd(estimate.totalUsd, true)}`
}

/**
 * The ceiling, said before anything is spent: a look that drifts is rendered
 * once more and judged again, so the bill can be up to this. Empty when the
 * ceiling is the total, or unknown.
 */
export function formatEstimateCeiling(estimate: VisualisationEstimate | null): string {
  if (!estimate || !estimate.configured || estimate.maxUsd === null || estimate.maxUsd === estimate.totalUsd) return ''
  return `up to ${formatUsd(estimate.maxUsd, true)} if looks are retried`
}

/**
 * What the gate said about a look, in the words the canvas shows: nothing
 * for a pass, one line naming what failed otherwise. Downloading a flagged
 * look is still allowed; the line is so nobody is surprised later.
 */
export function verdictOf(check: LookCheck | null): { readonly tone: 'pass' | 'warn' | 'none'; readonly text: string } {
  if (!check || check.verdict === 'unchecked') return { tone: 'none', text: check ? 'Not checked' : '' }
  if (check.verdict === 'pass') return { tone: 'pass', text: 'Checked: same venue, as briefed' }
  const parts: string[] = []
  if (check.missing.length > 0) parts.push(`Missing from the board: ${check.missing.slice(0, 3).join(', ')}`)
  if (check.keepMissing.length > 0) parts.push(`Changed: ${check.keepMissing.slice(0, 2).join(', ')}`)
  if (check.lightingMatches === false) parts.push(`Lighting: ${check.timeOfDay ?? 'different'}`)
  if (!check.frameKept) parts.push('The frame changed shape')
  if (check.people) parts.push('People appeared')
  if (check.text) parts.push('Text appeared')
  if (parts.length === 0 && check.notes.length > 0) parts.push(check.notes.slice(0, 2).join('; '))
  return { tone: 'warn', text: parts.length > 0 ? parts.join(' · ') : check.verdict === 'fail' ? 'This look changed the venue' : 'This look may have changed parts of the venue' }
}

/** Just the render, for Regenerate, or both stages again, for Rewrite. */
export function formatActionCost(estimate: VisualisationEstimate | null, action: 'regenerate' | 'rebrief'): string {
  if (!estimate || !estimate.configured) return ''
  const usd = action === 'regenerate' ? estimate.renderUsd : estimate.totalUsd
  return usd === null ? 'unpriced' : formatUsd(usd, true)
}

/** What the overlay says at each stage, in plain words. */
export function describeStage(status: VisualisationStatus): string {
  switch (status) {
    case 'pending':
      return 'Queued…'
    case 'briefing':
      return 'Reading the venue and writing the brief…'
    case 'rendering':
      return 'Rendering the looks…'
    case 'ready':
      return 'Ready'
    case 'failed':
      return 'Something went wrong'
  }
}

/** The two things a run does, as the overlay lists them. */
export const RUN_STAGES: readonly string[] = ['Reading the venue, writing the brief', 'Rendering the looks']

/** Which of `RUN_STAGES` is under way: 0 or 1; 2 once done; -1 for a failure. */
export function stageIndex(status: VisualisationStatus): number {
  switch (status) {
    case 'pending':
    case 'briefing':
      return 0
    case 'rendering':
      return 1
    case 'ready':
      return 2
    case 'failed':
      return -1
  }
}

/**
 * Whether a ready look's brief still applies, so Regenerate can render again
 * without paying the stylist: same function, same area, and the same words
 * to the stylist. New notes are a new brief — that is what notes are for.
 */
export function briefStillHolds(
  active: { readonly status: VisualisationStatus; readonly outputCount: number; readonly brief: unknown; readonly eventFunction: string; readonly areaKind: string; readonly notes: string | null } | null,
  canvas: { readonly eventFunction: string; readonly areaKind: string },
  notes: string,
): boolean {
  if (!active || active.status !== 'ready' || active.outputCount === 0 || active.brief === null) return false
  if (active.eventFunction !== canvas.eventFunction || active.areaKind !== canvas.areaKind) return false
  return (active.notes ?? '').trim() === notes.trim()
}

/** A board's name, a preset's name, the reference photo for a run with no theme, or a plain word for a theme nothing knows any more. */
export function themeName(themeId: string | null, boards: readonly MoodBoardSummary[]): string {
  if (!themeId) return 'Reference photo'
  return boards.find((board) => board.id === themeId)?.name ?? presetById(themeId)?.name ?? 'Theme'
}

/** What cleaning will cost: one image through the renderer. */
export function formatCleanCost(estimate: VisualisationEstimate | null): string {
  if (!estimate) return '…'
  if (!estimate.configured) return 'not configured'
  return estimate.cleanUsd === null ? 'unpriced' : formatUsd(estimate.cleanUsd, true)
}

/** Themes with a finished look on this canvas — the rail marks them, and picking one costs nothing. */
export function readyThemeIds(runs: readonly VisualisationSummary[]): ReadonlySet<string> {
  return new Set(runs.filter((run) => run.status === 'ready' && run.outputCount > 0).map((run) => run.themeId).filter((id): id is string => id !== null))
}

/**
 * A preset's thumbnail: its palette as diagonal bands with hard edges, so
 * four colours read as four colours and not as a blur between them.
 */
export function paletteGradient(palette: readonly string[]): string {
  if (palette.length === 0) return 'linear-gradient(135deg, #2a323e, #12161c)'
  const step = 100 / palette.length
  const stops = palette.map((hex, i) => `${hex} ${(i * step).toFixed(2)}% ${((i + 1) * step).toFixed(2)}%`)
  return `linear-gradient(135deg, ${stops.join(', ')})`
}

/** "main-hall--ivory-mandap-2.jpg": the room, the look, which one. */
export function downloadName(canvasName: string, theme: string, index: number): string {
  const slug = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'look'
  return `${slug(canvasName)}--${slug(theme)}-${index + 1}.jpg`
}

/** The route id that stands for "every venue in no wedding". */
export const UNFILED = 'unfiled'

/**
 * The venues that belong to no wedding.
 *
 * A venue whose folder was archived counts too: archiving writes to no canvas
 * row, so the only thing keeping those venues reachable is this fallback.
 * Getting it wrong would strand them with no screen that lists them.
 */
export function unfiledOf(
  canvases: readonly VisualiseCanvasSummary[],
  folders: readonly VisualiseFolderSummary[],
): readonly VisualiseCanvasSummary[] {
  const live = new Set(folders.map((folder) => folder.id))
  return canvases.filter((canvas) => canvas.folderId === null || !live.has(canvas.folderId))
}

/** The venues on one wedding's screen; `UNFILED` asks for the loose ones. */
export function venuesIn(
  folderId: string,
  canvases: readonly VisualiseCanvasSummary[],
  folders: readonly VisualiseFolderSummary[],
): readonly VisualiseCanvasSummary[] {
  if (folderId === UNFILED) return unfiledOf(canvases, folders)
  return canvases.filter((canvas) => canvas.folderId === folderId)
}
