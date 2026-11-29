import { Eraser, LoaderCircle, RefreshCw, Sparkles, TriangleAlert, X } from 'lucide-react'
import type { BaseImage, VisualisationDetail } from '@venue/shared'
import { pairFor, pairLabels } from '../../utils/compareSlider'
// `verdictOf` and the `Check` icon are read only by the hidden verdict marks below.
import { RUN_STAGES, stageIndex } from '../../utils/visualiseCanvas'
import { running } from '../../store/useVisualiseStore'
import { CompareSlider } from './CompareSlider'
import { SegmentedControl } from './SegmentedControl'

const BASE_OPTIONS: readonly { readonly id: BaseImage; readonly label: string }[] = [
  { id: 'original', label: 'Original' },
  { id: 'cleaned', label: 'Cleaned' },
]

/**
 * The venue photo, and whatever there is to compare it with.
 *
 * One mechanism: a divider. With a look, the base photo is left of it and the
 * look is right; with only a cleaned room, the original is left and the bare
 * room is right; with neither, the photo alone. Both layers share one box, so
 * the pillars do not move as the line crosses them. A run or a clean under
 * way is drawn *over* the photo rather than on another screen; a failure the
 * same, with the way back beside it. When the stylist thought the room was
 * already dressed, a quiet suggestion to clean sits over the photo, with its
 * price — it never cleans on its own.
 */
export function CanvasFrame({
  venueUrl,
  venueSize,
  cleanedUrl,
  baseImage,
  onBaseImage,
  cleaning,
  cleanError,
  onClean,
  run,
  outputIndex,
  themeLabel,
  hint,
  onRetry,
  // onRetryLook — read only by the hidden verdict pill; the prop stays so the page need not change.
  busy = false,
  compare,
  onCompare,
  suggestion,
  onDismissSuggestion,
}: {
  readonly venueUrl: string
  /** The photo's own pixel size; a look in another shape is a different picture, and is said so. */
  readonly venueSize: { readonly width: number; readonly height: number }
  readonly cleanedUrl: string | null
  readonly baseImage: BaseImage
  readonly onBaseImage: (base: BaseImage) => void
  readonly cleaning: boolean
  readonly cleanError: string | null
  readonly onClean: () => void
  /** The active source's newest run, or null when it has none yet. */
  readonly run: VisualisationDetail | null
  readonly outputIndex: number
  readonly themeLabel: string | null
  /** One line under the photo when nothing is showing yet. */
  readonly hint: string | null
  readonly onRetry?: () => void
  /** "Try again" on the look in the frame: that one rendered once more, stricter. */
  readonly onRetryLook?: () => void
  readonly busy?: boolean
  /** The divider, 0..1, kept by the page so it holds across looks and themes. */
  readonly compare: number
  readonly onCompare: (fraction: number) => void
  /** "This venue looks decorated" — what the stylist saw, and what cleaning costs. */
  readonly suggestion: { readonly reason: string; readonly cost: string } | null
  readonly onDismissSuggestion: () => void
}): React.JSX.Element {
  const output = run?.status === 'ready' ? run.outputs[Math.min(outputIndex, run.outputs.length - 1)] ?? null : null
  const hasCleaned = cleanedUrl !== null
  const base = baseImage === 'cleaned' && cleanedUrl ? cleanedUrl : venueUrl
  const pair = pairFor(output !== null, baseImage, hasCleaned)
  const inFlight = running(run)
  const stage = run ? stageIndex(run.status) : -1
  // The whole point of the divider is that both sides are the same room from the same spot; a look in another frame breaks that, and the frame says so rather than let the letterboxing pass as a comparison.
  const framingChanged = output !== null && Math.abs(output.width / output.height - venueSize.width / venueSize.height) > 0.03
  // What the gate said about this look, for the hidden verdict pill below.
  // const verdict = verdictOf(output?.check ?? null)

  return (
    <div className="relative h-full w-full overflow-hidden rounded-xl border border-ink-700 bg-ink-950">
      {pair ? (
        <CompareSlider
          before={{ url: pair === 'original-cleaned' ? venueUrl : base, alt: pair === 'original-cleaned' ? 'The venue as photographed' : baseImage === 'cleaned' ? 'The venue, cleaned' : 'The venue as photographed' }}
          after={{ url: output?.url ?? cleanedUrl ?? base, alt: output ? (themeLabel ? `The venue dressed as ${themeLabel}` : 'The venue, dressed') : 'The venue, cleaned' }}
          labels={pairLabels(pair)}
          fraction={compare}
          onFraction={onCompare}
        />
      ) : (
        <img src={base} alt="The venue as photographed" className="absolute inset-0 h-full w-full object-contain" draggable={false} />
      )}

      {/* What is in the frame, in words, and which photo renders start from. */}
      <div className="pointer-events-none absolute top-3 left-3 flex flex-col items-start gap-2">
        {output ? (
          <span className="rounded-full border border-ink-700 bg-ink-900/90 px-2.5 py-1 text-[11.5px] text-slate-200">
            {themeLabel ? `Dressed · ${themeLabel}` : 'Dressed'}
          </span>
        ) : null}
        {framingChanged ? (
          <span className="flex items-center gap-1.5 rounded-full border border-amber-400/40 bg-ink-900/90 px-2.5 py-1 text-[11.5px] text-amber-200" title={`This look is ${output?.width} × ${output?.height}; the venue photo is ${venueSize.width} × ${venueSize.height}.`}>
            <TriangleAlert size={12} /> This look changed the framing — regenerate for the same view
          </span>
        ) : null}
        {/* The gate's verdict pill — "Checked" on a pass, an amber line naming what failed with "Try again" —
            is hidden for now, not removed: the gate still runs and stores `check` on every look, the
            stricter retry still happens on the server, and `onRetryLook` stays wired from the page.
            Uncommenting this block (and `verdict`, `verdictOf`, `Check` above) brings it back.
        {output && verdict.tone === 'pass' ? (
          <span className="flex items-center gap-1.5 rounded-full border border-emerald-400/30 bg-ink-900/90 px-2.5 py-1 text-[11.5px] text-emerald-200" title={verdict.text}>
            <Check size={12} /> Checked
          </span>
        ) : null}
        {output && verdict.tone === 'warn' ? (
          <span className="pointer-events-auto flex max-w-md flex-wrap items-center gap-1.5 rounded-full border border-amber-400/40 bg-ink-900/90 px-2.5 py-1 text-[11.5px] text-amber-200" title={verdict.text}>
            <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-amber-400" />
            <span className="min-w-0 truncate">{verdict.text}</span>
            {onRetryLook ? (
              <button type="button" disabled={busy || inFlight} onClick={onRetryLook} className="flex items-center gap-1 rounded-full bg-amber-400 px-2 py-0.5 text-[11px] font-semibold text-ink-950 disabled:opacity-50">
                <RefreshCw size={10} /> Try again
              </button>
            ) : null}
          </span>
        ) : null}
        */}
        {hasCleaned ? (
          <div className="pointer-events-auto rounded-lg border border-ink-700 bg-ink-900/90" title="Which photo renders start from">
            <SegmentedControl label="Base photo" options={BASE_OPTIONS} value={baseImage} onChange={onBaseImage} size="sm" disabled={cleaning || inFlight} />
          </div>
        ) : null}
      </div>

      {/* A run or a clean under way, over the photo: the photo dims, a scan line moves, the stages tick. */}
      {inFlight || cleaning ? (
        <div className="scan-shimmer absolute inset-0 flex items-end justify-center bg-ink-950/55 p-4">
          <div className="anim-rise flex flex-col gap-2 rounded-xl border border-ink-700 bg-ink-900/95 px-4 py-3 text-[12.5px] backdrop-blur">
            {cleaning && !inFlight ? (
              <span className="flex items-center gap-2 text-amber-200"><LoaderCircle size={13} className="animate-spin" /> Cleaning the venue — stripping the decoration, keeping the room</span>
            ) : (
              RUN_STAGES.map((label, index) => (
                <span key={label} className={`flex items-center gap-2 ${index < stage ? 'text-emerald-300' : index === stage ? 'text-amber-200' : 'text-slate-500'}`}>
                  {index < stage ? <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" /> : index === stage ? <LoaderCircle size={13} className="animate-spin" /> : <span className="h-1.5 w-1.5 rounded-full bg-ink-600" />}
                  {label}
                </span>
              ))
            )}
            <span className="text-[11px] text-slate-500">You can leave — it carries on and is here when you come back.</span>
          </div>
        </div>
      ) : null}

      {run?.status === 'failed' ? (
        <div className="absolute inset-x-3 bottom-12 flex flex-wrap items-center gap-2 rounded-xl border border-red-500/40 bg-red-950/80 px-3 py-2.5 text-[12.5px] text-red-100 backdrop-blur">
          <TriangleAlert size={15} className="shrink-0" />
          <span className="min-w-0 flex-1">{plainError(run.error)}</span>
          {onRetry ? (
            <button type="button" disabled={busy} onClick={onRetry} className="flex min-h-[36px] items-center gap-1.5 rounded-lg bg-amber-400 px-3 text-[12px] font-semibold text-ink-950 disabled:opacity-50">
              {busy ? <LoaderCircle size={13} className="animate-spin" /> : <RefreshCw size={13} />} Try again
            </button>
          ) : null}
        </div>
      ) : null}

      {cleanError && !cleaning ? (
        <div className="absolute inset-x-3 top-3 flex flex-wrap items-center gap-2 rounded-xl border border-red-500/40 bg-red-950/80 px-3 py-2.5 text-[12.5px] text-red-100 backdrop-blur md:left-auto md:max-w-md">
          <TriangleAlert size={15} className="shrink-0" />
          <span className="min-w-0 flex-1">Cleaning did not finish: {plainError(cleanError)}</span>
          <button type="button" disabled={busy} onClick={onClean} className="flex min-h-[36px] items-center gap-1.5 rounded-lg bg-amber-400 px-3 text-[12px] font-semibold text-ink-950 disabled:opacity-50">
            <Eraser size={13} /> Try again
          </button>
        </div>
      ) : null}

      {/* The stylist saw decoration already in the photo. Quiet, priced, dismissable. */}
      {suggestion && !cleaning ? (
        <div className="anim-rise absolute inset-x-3 top-3 flex flex-wrap items-center gap-2 rounded-xl border border-amber-400/40 bg-ink-900/90 px-3 py-2.5 text-[12.5px] text-slate-100 backdrop-blur md:left-auto md:max-w-md">
          <Sparkles size={14} className="shrink-0 text-amber-400" />
          <span className="min-w-0 flex-1">
            This venue looks decorated. Clean it first?
            {suggestion.reason ? <span className="block text-[11.5px] text-slate-400">{suggestion.reason}</span> : null}
          </span>
          <button type="button" disabled={busy} onClick={onClean} className="flex min-h-[36px] items-center gap-1.5 rounded-lg bg-amber-400 px-3 text-[12px] font-semibold text-ink-950 disabled:opacity-50">
            <Eraser size={13} /> Clean venue <span className="font-normal opacity-70">{suggestion.cost}</span>
          </button>
          <button type="button" onClick={onDismissSuggestion} aria-label="Not now" className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:text-slate-100">
            <X size={14} />
          </button>
        </div>
      ) : null}

      {!pair && !inFlight && !cleaning && hint ? (
        <p className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full border border-ink-700 bg-ink-900/85 px-3.5 py-1.5 text-[11.5px] whitespace-nowrap text-slate-400 backdrop-blur">
          {hint}
        </p>
      ) : null}
    </div>
  )
}

/** The looks a run made, small, under the frame; the one in the frame is ringed. */
export function Variations({ run, index, onIndex }: { readonly run: VisualisationDetail; readonly index: number; readonly onIndex: (index: number) => void }): React.JSX.Element | null {
  if (run.status !== 'ready' || run.outputs.length < 2) return null
  return (
    <div role="listbox" aria-label="Looks" className="flex gap-2 overflow-x-auto pb-1">
      {run.outputs.map((output, i) => {
        // The gate's word on each look, for the hidden marks below: const verdict = verdictOf(output.check)
        return (
          <button
            key={output.id}
            type="button"
            role="option"
            aria-selected={i === index}
            onClick={() => onIndex(i)}
            className={`relative h-14 w-[74px] shrink-0 overflow-hidden rounded-lg border transition ${i === index ? 'border-amber-400 ring-2 ring-amber-400/30' : 'border-ink-700 hover:border-ink-500'}`}
          >
            <img src={output.url} alt={`Look ${i + 1}`} className="h-full w-full object-cover" loading="lazy" />
            {/* The gate's tick and dot on each thumbnail are hidden with the pill above, not removed
                (add `title={verdict.text || undefined}` back on the button with them):
            {verdict.tone === 'pass' ? (
              <span aria-label="Checked" className="absolute right-1 top-1 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-ink-950/80 text-emerald-300"><Check size={9} /></span>
            ) : verdict.tone === 'warn' ? (
              <span aria-label={verdict.text} className="absolute right-1 top-1 h-2.5 w-2.5 rounded-full border border-ink-950/60 bg-amber-400" />
            ) : null}
            */}
          </button>
        )
      })}
    </div>
  )
}

/** The API's error strings quote providers and status codes; the frame says what a decorator can act on. */
function plainError(error: string | null): string {
  if (!error) return 'The run did not finish.'
  if (/not configured/i.test(error)) return 'Rendering is not set up on this server yet.'
  if (/429|rate limit/i.test(error)) return 'The image model is busy. Try again in a minute.'
  if (/refused|4\d\d/.test(error)) return 'The image model refused this photo. A clearer, better-lit photo usually helps.'
  if (/stopped before it finished/i.test(error)) return 'The run stopped before it finished.'
  return error
}
