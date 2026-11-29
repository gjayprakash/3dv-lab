import { Check, Clapperboard, LoaderCircle, TriangleAlert, X } from 'lucide-react'
import { useProjectStore } from '../../store/useProjectStore'
import { useStore } from '../../store/useStore'
import { useTourDownload } from '../../hooks/useTourDownload'

/**
 * Making a film of the venue, from the studio's chrome.
 *
 * In the header rather than the tools panel because it is not a tool for
 * arranging a room — it produces the thing a planner sends a client, which puts
 * it beside Save. It also has to stay reachable while the panels are scrolled,
 * collapsed, or on a phone not on screen at all.
 *
 * The idle halo is there to be found, not watched: one soft ring on a
 * pseudo-element, so the button never resizes and the row cannot reflow. The
 * blanket reduced-motion rule stills it, so it needs nothing of its own.
 */

function clock(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds))
  return whole >= 60 ? `${Math.floor(whole / 60)}m ${whole % 60}s` : `${whole}s`
}

export function DownloadTourButton({ compact = false }: { readonly compact?: boolean }): React.JSX.Element | null {
  const project = useProjectStore((state) => state.project)
  const hasPlan = useStore((state) => state.wallPaths.length > 0)
  const { phase, progress, eta, error, notice, waiting, start, cancel } = useTourDownload(project?.name ?? null, project?.id ?? null)

  // Nothing to film without a room, and a button that only explains its own
  // uselessness is worse than no button.
  if (!hasPlan) return null

  const busy = phase === 'preparing' || phase === 'rendering'
  const percent = Math.round(progress * 100)

  const label = busy
    ? `Rendering the tour, ${percent} percent done. Activate to cancel.`
    : 'Download a tour of this venue as a video'

  return (
    <div className="relative flex items-center">
      <button
        type="button"
        onClick={busy ? cancel : start}
        aria-label={label}
        aria-pressed={busy}
        title={error ?? label}
        data-tour="download-tour"
        className={`anim-halo relative flex items-center gap-2 overflow-hidden rounded-lg border px-3 py-1.5 text-[12.5px] font-semibold transition-all duration-200 active:scale-[0.97] ${
          phase === 'error'
            ? 'border-red-400/60 bg-red-500/10 text-red-200'
            : phase === 'done'
              ? 'border-emerald-400/60 bg-emerald-400/10 text-emerald-200'
              : busy
                ? 'border-amber-400/70 bg-amber-400/15 text-amber-100'
                : 'border-amber-400/50 bg-amber-400/10 text-amber-200 hover:border-amber-400 hover:bg-amber-400/20'
        }`}
      >
        {/* Progress as a fill behind the label, so the button is the bar. */}
        {phase === 'rendering' ? (
          <span
            aria-hidden="true"
            className="absolute inset-y-0 left-0 bg-amber-400/25 transition-[width] duration-150"
            style={{ width: `${percent}%` }}
          />
        ) : null}

        <span className="relative flex items-center gap-2">
          {phase === 'done' ? <Check size={14} aria-hidden="true" />
            : phase === 'error' ? <TriangleAlert size={14} aria-hidden="true" />
            : busy ? <LoaderCircle size={14} className="animate-spin" aria-hidden="true" />
            : <Clapperboard size={14} aria-hidden="true" />}

          {phase === 'preparing' ? 'Preparing…'
            : phase === 'rendering' ? (waiting ? 'Paused' : compact ? `${percent}%` : `${percent}% · ${eta === null ? '…' : clock(eta)} left`)
            : phase === 'done' ? 'Saved'
            : phase === 'error' ? 'Retry'
            : compact ? 'Tour' : 'Download Tour Plan'}

          {phase === 'rendering' ? <X size={13} aria-hidden="true" className="opacity-70" /> : null}
        </span>
      </button>

      {/* Announced as well as drawn: progress that only exists as a colour
          reaches nobody using a screen reader. */}
      <span className="sr-only" aria-live="polite">
        {phase === 'rendering' ? `Rendering, ${percent} percent` : phase === 'done' ? 'Tour saved' : phase === 'error' ? `Tour failed: ${error ?? ''}` : ''}
      </span>

      {waiting ? (
        <p role="status" className="anim-fade absolute top-full right-0 z-20 mt-1 w-64 rounded-md border border-amber-400/40 bg-ink-950 px-2.5 py-1.5 text-[11.5px] text-amber-100 shadow-lg">
          Waiting for this tab. A background tab draws black frames, so the
          render holds until you come back.
        </p>
      ) : null}

      {error || notice ? (
        <p
          role={error ? 'alert' : 'status'}
          className={`anim-fade absolute top-full right-0 z-20 mt-1 w-64 rounded-md border bg-ink-950 px-2.5 py-1.5 text-[11.5px] shadow-lg ${
            error ? 'border-red-500/40 text-red-200' : 'border-ink-600 text-slate-300'
          }`}
        >
          {error ?? notice}
        </p>
      ) : null}
    </div>
  )
}
