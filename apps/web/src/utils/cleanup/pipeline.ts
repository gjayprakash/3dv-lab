import type { CleanupResult, WallOpening, AiUsageReceipt } from '@venue/shared'
import { api } from '../../api/client'
import type { ParseResult, Point2D, WallPath } from '../../types'
import { toWallPaths } from '../pdfParser'
import { distance, type Box, type DetailedDetection, type WallCandidate } from '../wallDetection'
import {
  applyVerdicts,
  cutOpenings,
  diffPlans,
  standardize,
  toCleanupCandidates,
  type CleanedWalls,
  type Opening,
  type PlanDiff,
} from './applyCleanup'
import { renderCandidateOverlay } from './overlay'

/**
 * The whole "Clean with AI" run, from a detailed parse to wall paths.
 *
 * Two halves. `askDrafter` is the one paid step: it draws the numbered
 * overlay, sends it with the page and the candidate table, and returns the
 * model's labels. `buildCleaned` is pure and cheap, and runs again on every
 * checkbox in the preview: the user's overrides are folded into the verdicts
 * and the geometry is rebuilt from the same detection each time, so the
 * preview and the saved plan can never disagree.
 */

/** Wall height and minimum run the raw parse used, so cleaned walls match it. */
const WALL_HEIGHT = 2.8
const MIN_SEGMENT_M = 0.15
/** How far an opening's edge may sit from a wall's end and still be that wall's doorway. */
const OPENING_ATTACH_M = 0.3

export interface Detailed extends ParseResult {
  readonly detection: DetailedDetection
  readonly pageImage: string
}

/** A parse that can be cleaned: it has the candidates and the page image. */
export function isDetailed(parsed: ParseResult): parsed is Detailed {
  return parsed.detection !== undefined && parsed.pageImage !== undefined && parsed.pageTransform !== undefined
}

export type Progress = 'reading' | 'labelling' | 'cutting'

/** The drafter's answer and what asking cost. */
export interface DrafterAnswer {
  readonly result: CleanupResult
  readonly usage: AiUsageReceipt | null
}

/** The model's labels for a parsed plan. The only network call in the feature. */
export async function askDrafter(
  parsed: Detailed,
  onProgress: (step: Progress, count: number) => void,
  projectId: string | null = null,
): Promise<DrafterAnswer> {
  const { detection } = parsed
  onProgress('reading', detection.candidates.length)
  const candidates = toCleanupCandidates(detection, parsed.scale)
  const shown = new Set(candidates.map((candidate) => candidate.id))
  const overlayImage = await renderCandidateOverlay(
    parsed.pageImage,
    detection.candidates.filter((candidate) => shown.has(candidate.id)),
    parsed.pageTransform as NonNullable<ParseResult['pageTransform']>,
  )
  onProgress('labelling', candidates.length)
  const answer = await api.cleanupFloorPlan({
    pageImage: parsed.pageImage,
    overlayImage,
    candidates,
    textLabels: [...new Set(detection.labels.map((label) => label.text.trim()).filter(Boolean))].slice(0, 500),
    metresPerUnit: detection.metersPerUnit,
    ...(projectId ? { projectId } : {}),
  })
  onProgress('cutting', answer.result.openings.length)
  return answer
}

/** A wall the model removed that the detector had kept — what the preview lists with a checkbox. */
export interface Removal {
  readonly candidate: WallCandidate
  readonly role: string
}

export function removalsOf(detection: DetailedDetection, result: CleanupResult): Removal[] {
  const out: Removal[] = []
  for (const verdict of result.verdicts) {
    const candidate = detection.candidates[verdict.id]
    if (candidate?.kept && !verdict.keep) out.push({ candidate, role: verdict.role })
  }
  return out
}

export interface CleanedPlan {
  readonly cleaned: CleanedWalls
  readonly diff: PlanDiff
  /** Plan space, metres — what gets saved. */
  readonly wallPaths: WallPath[]
}

/**
 * The cleaned plan from a detection and the model's labels, with the user's
 * un-removals folded in. Pure: called for the first preview and on every
 * toggle after it.
 */
export function buildCleaned(parsed: Detailed, result: CleanupResult, restore: ReadonlySet<number>): CleanedPlan {
  const { detection } = parsed
  const verdicts = result.verdicts.map((verdict) => (restore.has(verdict.id) ? { ...verdict, keep: true } : verdict))
  const box = detection.envelope ?? { minX: 0, minY: 0, maxX: 1, maxY: 1 }

  const kept = applyVerdicts(detection, { ...result, verdicts })
  const cut = cutOpenings(kept, result.openings, detection.candidates, parsed.scale)
  const cleaned = standardize(cut, parsed.scale)
  const paths = toWallPaths(cleaned.walls, box, parsed.scale, { wallHeight: WALL_HEIGHT, minSegmentLength: MIN_SEGMENT_M })

  return {
    cleaned,
    diff: diffPlans(detection.walls, cleaned),
    wallPaths: attachOpenings(paths, cleaned.openings, box, parsed.scale),
  }
}

/**
 * Records each cut opening on the wall that leads into it.
 *
 * Openings are found in page units; the paths are already in metres, so the
 * opening's edges are scaled the same way and matched to path ends. The
 * record goes on the path whose *end* meets the gap (`t = 1`, the gap runs on
 * from there); failing that, on one whose start does (`t = 0`, the gap runs
 * back from there). Walk mode reads these to start inside the entrance.
 */
function attachOpenings(paths: WallPath[], openings: readonly Opening[], box: Box, scale: number): WallPath[] {
  if (openings.length === 0) return paths
  const cx = (box.minX + box.maxX) / 2
  const cy = (box.minY + box.maxY) / 2
  const toMetres = (p: Point2D): Point2D => ({ x: (p.x - cx) * scale, y: (p.y - cy) * scale })

  const extra = new Map<number, WallOpening[]>()
  for (const opening of openings) {
    const half = opening.widthUnits / 2
    const edges = [
      { x: opening.position.x - opening.direction.x * half, y: opening.position.y - opening.direction.y * half },
      { x: opening.position.x + opening.direction.x * half, y: opening.position.y + opening.direction.y * half },
    ].map(toMetres)
    const record: WallOpening = {
      kind: opening.kind,
      ...(opening.label ? { label: opening.label } : {}),
      t: 1,
      width: opening.widthUnits * scale,
    }

    let best: { index: number; t: 0 | 1; d: number } | null = null
    paths.forEach((path, index) => {
      if (path.closed || path.points.length < 2) return
      const start = path.points[0] as Point2D
      const end = path.points[path.points.length - 1] as Point2D
      for (const edge of edges) {
        const dEnd = distance(end, edge)
        if (dEnd <= OPENING_ATTACH_M && (!best || dEnd < best.d || (best.t === 0 && dEnd <= best.d))) best = { index, t: 1, d: dEnd }
        const dStart = distance(start, edge)
        if (dStart <= OPENING_ATTACH_M && (!best || (best.t === 0 && dStart < best.d))) best = { index, t: 0, d: dStart }
      }
    })
    if (!best) continue
    const found = best as { index: number; t: 0 | 1 }
    extra.set(found.index, [...(extra.get(found.index) ?? []), { ...record, t: found.t }])
  }

  return paths.map((path, index) => {
    const openingsHere = extra.get(index)
    return openingsHere ? { ...path, openings: openingsHere } : path
  })
}
