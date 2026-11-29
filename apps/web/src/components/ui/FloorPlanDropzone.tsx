import { useMemo, useState } from 'react'
import { Check, LoaderCircle, /* Sparkles, */ TriangleAlert, X } from 'lucide-react'
import type { AiUsageReceipt as Receipt, CleanupResult, FloorPlanDetail } from '@venue/shared'
import { ApiRequestError, apiErrorMessage } from '../../api/client'
import { useAiUsageStore } from '../../store/useAiUsageStore'
import { useFloorPlansStore, type SaveChoice, type StagedPlan } from '../../store/useFloorPlansStore'
import { useProjectStore } from '../../store/useProjectStore'
import type { WallPath } from '../../types'
import { askDrafter, isDetailed, type Progress } from '../../utils/cleanup/pipeline'
import { planThumbnail } from '../../utils/planThumbnail'
import { AiUsageReceipt } from './AiUsageReceipt'
import { CleanupPreview } from './CleanupPreview'
import { largePdfWarning } from '../../utils/largeUpload'
import { FileDropzone } from './FileDropzone'

type Stage =
  | { readonly kind: 'idle' }
  | { readonly kind: 'review'; readonly staged: StagedPlan }
  | { readonly kind: 'cleaning'; readonly staged: StagedPlan; readonly progress: string }
  | { readonly kind: 'cleaned'; readonly staged: StagedPlan; readonly result: CleanupResult; readonly usage: Receipt | null }

function progressText(step: Progress, count: number): string {
  if (step === 'reading') return 'Reading the drawing…'
  if (step === 'labelling') return `Labelling ${count} paths…`
  return count === 0 ? 'No openings to cut — finishing…' : `Cutting ${count} opening${count === 1 ? '' : 's'}…`
}

/**
 * Upload target for a new floor plan.
 *
 * Used both on the Floor Plans page and inside the studio picker, so there is a
 * single upload path: a plan is always parsed the same way and always lands in
 * the library. Parsing and saving are two steps now, with the reading shown in
 * between: the parser's result can be saved as it is, or handed to the
 * drafter model first. Nothing leaves the browser unless that button is
 * clicked, and if the call fails the parser's reading is still there to save.
 */
export function FloorPlanDropzone({
  onUploaded,
  compact = false,
}: {
  readonly onUploaded?: (plan: FloorPlanDetail) => void
  readonly compact?: boolean
}): React.JSX.Element {
  const uploading = useFloorPlansStore((state) => state.uploading)
  const parse = useFloorPlansStore((state) => state.parse)
  const save = useFloorPlansStore((state) => state.save)
  // Inside the studio picker there is an open project to file the cost under; on the Plans page there is not.
  const projectId = useProjectStore((state) => state.project?.id ?? null)
  const bumpUsage = useAiUsageStore((state) => state.bump)

  const [stage, setStage] = useState<Stage>({ kind: 'idle' })
  const [error, setError] = useState<string | null>(null)
  // Advice about this file rather than a failure of it, so it lives here and
  // not in the store: the parse goes ahead either way.
  const [warning, setWarning] = useState<string | null>(null)
  /** The receipt of a drafter call that failed, shown with its error. */
  const [failedUsage, setFailedUsage] = useState<Receipt | null>(null)
  const [restore, setRestore] = useState<ReadonlySet<number>>(new Set())

  const finish = async (staged: StagedPlan, choice?: SaveChoice): Promise<void> => {
    setError(null)
    const plan = await save(staged, choice)
    if (plan) {
      setStage({ kind: 'idle' })
      onUploaded?.(plan)
    }
  }

  const clean = async (staged: StagedPlan): Promise<void> => {
    if (!isDetailed(staged.parsed)) {
      setError('This drawing could not be rendered for the drafter to read. The parser’s reading can still be saved.')
      return
    }
    setError(null)
    setFailedUsage(null)
    setStage({ kind: 'cleaning', staged, progress: progressText('reading', 0) })
    try {
      const { result, usage } = await askDrafter(
        staged.parsed,
        (step, count) => setStage({ kind: 'cleaning', staged, progress: progressText(step, count) }),
        projectId,
      )
      bumpUsage()
      setRestore(new Set())
      setStage({ kind: 'cleaned', staged, result, usage })
    } catch (cause) {
      bumpUsage()
      // The original reading is untouched; the upload is never blocked by this.
      setError(`${apiErrorMessage(cause)} The parser’s reading is kept.`)
      setFailedUsage(cause instanceof ApiRequestError ? cause.usage : null)
      setStage({ kind: 'review', staged })
    }
  }

  const toggle = (id: number): void =>
    setRestore((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  if (stage.kind === 'idle') {
    return (
      <div className="flex flex-col gap-2">
        <FileDropzone
          accept="application/pdf,.pdf"
          compact={compact}
          busy={uploading}
          label="Drop a vector floor plan PDF, or click to browse"
          busyLabel="Reading plan…"
          hint="The walls are traced from the page; you check them before they are saved."
          onFile={async (file) => {
            setError(null)
            setWarning(largePdfWarning(file))
            const staged = await parse(file)
            if (staged) setStage({ kind: 'review', staged })
          }}
        />
        {warning ? (
          <p className="flex items-start gap-2 rounded-md border border-amber-400/40 bg-amber-400/10 px-2.5 py-2 text-[11.5px] text-amber-200">
            <TriangleAlert size={14} className="mt-px shrink-0" /> {warning}
          </p>
        ) : null}
        {error ? <ErrorNote message={error} /> : null}
      </div>
    )
  }

  if (stage.kind === 'cleaned' && isDetailed(stage.staged.parsed)) {
    return (
      <div className="flex flex-col gap-2">
        <CleanupPreview
          parsed={stage.staged.parsed}
          result={stage.result}
          usage={stage.usage}
          restore={restore}
          onToggle={toggle}
          onUse={(wallPaths: readonly WallPath[]) => void finish(stage.staged, { wallPaths, cleanedWithAi: true })}
          onKeep={() => void finish(stage.staged)}
          busy={uploading}
        />
        {error ? <ErrorNote message={error} /> : null}
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-2">
      <Review
        staged={stage.staged}
        compact={compact}
        busy={uploading}
        cleaning={stage.kind === 'cleaning' ? stage.progress : null}
        onSave={() => void finish(stage.staged)}
        onClean={() => void clean(stage.staged)}
        onDiscard={() => {
          setError(null)
          setFailedUsage(null)
          setStage({ kind: 'idle' })
        }}
      />
      {error ? <ErrorNote message={error} usage={failedUsage} /> : null}
    </div>
  )
}

/** The parser's reading, with the two ways forward. */
function Review({
  staged,
  compact,
  busy,
  cleaning,
  onSave,
  // onClean — read only by the hidden "Clean with AI" button; the prop stays so the caller need not change.
  onDiscard,
}: {
  readonly staged: StagedPlan
  readonly compact: boolean
  readonly busy: boolean
  /** Progress text while the drafter works, null otherwise. */
  readonly cleaning: string | null
  readonly onSave: () => void
  readonly onClean: () => void
  readonly onDiscard: () => void
}): React.JSX.Element {
  const { parsed, name } = staged
  const thumbnail = useMemo(() => planThumbnail(parsed.paths), [parsed])
  const scaleNote =
    parsed.scaleSource === 'dimensions'
      ? 'scale read from the drawing'
      : parsed.scaleSource === 'given'
        ? 'scale as given'
        : `fitted to ${Math.max(parsed.size.width, parsed.size.depth).toFixed(0)} m`
  // Used by the hidden "Clean with AI" button below.
  // const canClean = isDetailed(parsed)

  return (
    <div className="anim-rise flex flex-col gap-3 rounded-xl border border-ink-700 bg-ink-900 p-3">
      <div className="flex gap-3">
        <img
          src={thumbnail}
          alt={`Traced walls of ${name}`}
          className={`shrink-0 rounded-lg border border-ink-700 bg-ink-950 object-contain ${compact ? 'h-24 w-32' : 'h-32 w-44'}`}
        />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex items-start justify-between gap-2">
            <p className="truncate text-[13px] font-semibold text-slate-100">{name}</p>
            <button
              type="button"
              onClick={onDiscard}
              disabled={busy || cleaning !== null}
              title="Discard this reading"
              aria-label="Discard this reading"
              className="-mt-0.5 -mr-1 rounded-md p-1 text-slate-500 transition hover:bg-ink-800 hover:text-slate-200 disabled:opacity-40"
            >
              <X size={14} />
            </button>
          </div>
          <p className="font-mono text-[11px] text-slate-500">
            {parsed.paths.length} walls · {parsed.size.width.toFixed(1)} x {parsed.size.depth.toFixed(1)} m ·{' '}
            {scaleNote}
            {parsed.openings ? ` · ${parsed.openings} doorway${parsed.openings === 1 ? '' : 's'}` : ''}
          </p>
          {cleaning ? (
            <p className="anim-fade mt-1 flex items-center gap-2 text-[12px] text-slate-300">
              <LoaderCircle size={13} className="animate-spin text-amber-400" /> {cleaning}
            </p>
          ) : (
            <p className="mt-1 text-[11.5px] leading-relaxed text-slate-500">
              {/* With the drafter hidden, the sentence that offered it goes too:
                  "Save this reading as it is, or have the drafter clean it: it removes furniture and annotations,
                  finds the entrance, and straightens walls. The original is kept either way." */}
              Save this reading to your library. The original file is kept with it.
            </p>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2">
        {/* "Clean with AI" is hidden for now, not removed: the drafter pipeline,
            the `onClean` prop and the cleaning states below all stay wired, so
            uncommenting this button (and `canClean` above) brings it back.
        <button
          type="button"
          onClick={onClean}
          disabled={busy || cleaning !== null || !canClean}
          title={canClean ? undefined : 'The page could not be rendered for the drafter'}
          className="flex items-center gap-1.5 rounded-lg border border-amber-400/60 px-3 py-1.5 text-[12px] font-medium text-amber-200 transition-all duration-200 hover:bg-amber-400/10 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 disabled:active:scale-100"
        >
          {cleaning !== null ? <LoaderCircle size={13} className="animate-spin" /> : <Sparkles size={13} />} Clean
          with AI
        </button>
        */}
        <button
          type="button"
          onClick={onSave}
          disabled={busy || cleaning !== null}
          className="flex items-center gap-1.5 rounded-lg bg-amber-400 px-3.5 py-1.5 text-[12px] font-semibold text-ink-950 transition-all duration-200 hover:bg-amber-300 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-50 disabled:active:scale-100"
        >
          {busy ? <LoaderCircle size={13} className="animate-spin" /> : <Check size={13} />} Save to library
        </button>
      </div>
    </div>
  )
}

function ErrorNote({ message, usage = null }: { readonly message: string; readonly usage?: Receipt | null }): React.JSX.Element {
  return (
    <div className="anim-rise flex flex-col gap-1.5 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-[12px] text-red-200">
      <p className="flex items-start gap-2">
        <TriangleAlert size={14} className="mt-px shrink-0" /> <span className="break-words">{message}</span>
      </p>
      {/* A refused call was still a call; what it cost belongs with the error. */}
      <AiUsageReceipt receipt={usage} failed />
    </div>
  )
}
