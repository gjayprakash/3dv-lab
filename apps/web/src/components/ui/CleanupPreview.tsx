import { useMemo } from 'react'
import { Check, LoaderCircle, Undo2 } from 'lucide-react'
import type { AiUsageReceipt as Receipt, CleanupResult } from '@venue/shared'
import type { WallPath } from '../../types'
import { buildCleaned, removalsOf, type CleanedPlan, type Detailed } from '../../utils/cleanup/pipeline'
import { toWallPaths } from '../../utils/pdfParser'
import { drawPlan, type PlanMark } from '../../utils/planThumbnail'
import { AiUsageReceipt } from './AiUsageReceipt'

const KEPT = '#64748b'
const REMOVED = '#ef4444'
const CHANGED = '#f0b429'
const OPENING = '#22c55e'

/** Wall height and minimum run the raw parse used; the preview must frame the same paths. */
const PATH_OPTIONS = { wallHeight: 2.8, minSegmentLength: 0.15 } as const

/**
 * The before-and-after of a cleaning, and the say the user keeps over it.
 *
 * One drawing rather than two side by side: the parser's walls in grey, what
 * the model removed in red over them, what changed shape — a wall cut for a
 * doorway, one squared — in amber, and each opening as a green tick with its
 * kind. Under it, every removal the model made of a wall the detector had
 * kept, with a checkbox, because a model that is right nine times in ten
 * still needs the tenth undone; each toggle rebuilds the plan from the same
 * labels, so the drawing above is always what "Use cleaned plan" will save.
 */
export function CleanupPreview({
  parsed,
  result,
  usage,
  restore,
  onToggle,
  onUse,
  onKeep,
  busy,
}: {
  readonly parsed: Detailed
  readonly result: CleanupResult
  /** What the drafter's call cost; null when the receipt could not be written. */
  readonly usage: Receipt | null
  /** Candidate ids the user has un-removed. */
  readonly restore: ReadonlySet<number>
  readonly onToggle: (id: number) => void
  readonly onUse: (wallPaths: readonly WallPath[]) => void
  readonly onKeep: () => void
  readonly busy: boolean
}): React.JSX.Element {
  const built = useMemo(() => buildCleaned(parsed, result, restore), [parsed, result, restore])
  const removals = useMemo(() => removalsOf(parsed.detection, result), [parsed, result])
  const image = useMemo(() => previewImage(parsed, built), [parsed, built])

  const openingsByKind = useMemo(() => {
    const counts = new Map<string, number>()
    for (const opening of built.cleaned.openings) counts.set(opening.kind, (counts.get(opening.kind) ?? 0) + 1)
    return [...counts.entries()].map(([kind, count]) => (count > 1 ? `${kind} ×${count}` : kind)).join(', ')
  }, [built])
  const confidence = Math.round(result.confidence * 100)
  const removedCount = removals.filter((removal) => !restore.has(removal.candidate.id)).length

  return (
    <div className="anim-rise flex flex-col gap-3 rounded-xl border border-ink-700 bg-ink-900 p-3">
      <div className="flex flex-col gap-3 sm:flex-row">
        <img
          src={image}
          alt="The plan after cleaning: removed walls in red, changed walls in amber, openings in green"
          className="w-full rounded-lg border border-ink-700 bg-ink-950 object-contain sm:w-[300px]"
        />
        <div className="flex min-w-0 flex-1 flex-col gap-2 text-[12px]">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[13px] font-semibold text-slate-100">Cleaned reading</span>
            <span
              title="How sure the drafter was of its reading"
              className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                confidence >= 70 ? 'bg-emerald-400/15 text-emerald-300' : 'bg-amber-400/15 text-amber-300'
              }`}
            >
              {confidence}% confident
            </span>
          </div>
          {result.notes ? <p className="leading-relaxed text-slate-400">{result.notes}</p> : null}
          <p className="text-slate-400">
            <span className="text-slate-200">{built.wallPaths.length}</span> walls ·{' '}
            <span className="text-red-300">{removedCount}</span> removed ·{' '}
            <span className="text-emerald-300">{built.cleaned.openings.length}</span> opening
            {built.cleaned.openings.length === 1 ? '' : 's'}
            {openingsByKind ? <span className="text-slate-500"> ({openingsByKind})</span> : null}
          </p>
          <ul className="flex flex-wrap gap-x-3 gap-y-1 text-[10.5px] text-slate-500" aria-label="Legend">
            <Legend color={KEPT} label="kept" />
            <Legend color={REMOVED} label="removed" />
            <Legend color={CHANGED} label="cut or straightened" />
            <Legend color={OPENING} label="opening" />
          </ul>
          <AiUsageReceipt receipt={usage} className="mt-auto" />
        </div>
      </div>

      {removals.length > 0 ? (
        <div className="flex flex-col gap-1">
          <p className="text-[10.5px] tracking-wide text-slate-500 uppercase">
            Removed by the drafter · untick to keep
          </p>
          <ul className="max-h-40 overflow-y-auto rounded-lg border border-ink-700 bg-ink-950">
            {removals.map(({ candidate, role }) => {
              const removed = !restore.has(candidate.id)
              return (
                <li key={candidate.id}>
                  <label className="flex cursor-pointer items-center gap-2 px-2.5 py-1.5 text-[11.5px] text-slate-300 hover:bg-ink-800/60">
                    <input
                      type="checkbox"
                      checked={removed}
                      onChange={() => onToggle(candidate.id)}
                      className="h-3.5 w-3.5 accent-red-400"
                    />
                    <span className="font-mono text-slate-500">#{candidate.id}</span>
                    <span className={removed ? 'text-red-300' : 'text-slate-400 line-through'}>{role}</span>
                    <span className="min-w-0 flex-1 truncate text-slate-500">
                      {candidate.nearestText ?? `${(candidate.lengthUnits * parsed.scale).toFixed(1)} m`}
                    </span>
                  </label>
                </li>
              )
            })}
          </ul>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          onClick={onKeep}
          disabled={busy}
          className="flex items-center gap-1.5 rounded-lg border border-ink-700 px-3 py-1.5 text-[12px] text-slate-300 transition hover:border-slate-500 hover:text-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Undo2 size={13} /> Keep original
        </button>
        <button
          type="button"
          onClick={() => onUse(built.wallPaths)}
          disabled={busy}
          className="flex items-center gap-1.5 rounded-lg bg-amber-400 px-3.5 py-1.5 text-[12px] font-semibold text-ink-950 transition-all duration-200 hover:bg-amber-300 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? <LoaderCircle size={13} className="animate-spin" /> : <Check size={13} />} Use cleaned plan
        </button>
      </div>
    </div>
  )
}

function Legend({ color, label }: { readonly color: string; readonly label: string }): React.JSX.Element {
  return (
    <li className="flex items-center gap-1.5">
      <span aria-hidden="true" className="h-1.5 w-3 rounded-full" style={{ background: color }} />
      {label}
    </li>
  )
}

/** One image: the parser's walls, then what left and what changed over them, then the openings. */
function previewImage(parsed: Detailed, built: CleanedPlan): string {
  const box = parsed.detection.envelope ?? { minX: 0, minY: 0, maxX: 1, maxY: 1 }
  const cx = (box.minX + box.maxX) / 2
  const cy = (box.minY + box.maxY) / 2
  const marks: PlanMark[] = built.cleaned.openings.map((opening) => ({
    at: { x: (opening.position.x - cx) * parsed.scale, y: (opening.position.y - cy) * parsed.scale },
    label: opening.label ? `${opening.kind} · ${opening.label}` : opening.kind,
    color: OPENING,
  }))
  return drawPlan(
    [
      { paths: parsed.paths, color: KEPT },
      { paths: toWallPaths(built.diff.removed, box, parsed.scale, PATH_OPTIONS), color: REMOVED, weight: 1.3 },
      { paths: toWallPaths(built.diff.added, box, parsed.scale, PATH_OPTIONS), color: CHANGED, weight: 1.5 },
    ],
    marks,
  )
}
