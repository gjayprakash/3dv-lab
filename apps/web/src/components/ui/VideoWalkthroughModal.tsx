import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, Clapperboard, Download, Footprints, LoaderCircle, RefreshCw, TriangleAlert, X } from 'lucide-react'
import type { VideoCapabilities, VideoSettings, VisualiseVideoSummary } from '@venue/shared'
import { api } from '../../api/client'
import { useIsMobile } from '../../hooks/useBreakpoint'
import { useVisualiseVideoStore } from '../../store/useVisualiseVideoStore'
import { VIDEO_STAGES, defaultSettings, etaFor, formatVideoEstimate, isRunning, provenanceOf, stageIndexOf, verdictLine, videoFileName } from '../../utils/visualiseVideo'
import { SegmentedControl } from './SegmentedControl'
import { ShareButton } from './ShareButton'

/**
 * Asking for a walkthrough, watching it being made, and watching it.
 *
 * One modal with three faces rather than three screens, because it is one
 * thought: this look, walked through. The shot is always the walk, so the
 * settings face asks only what to film it at — the length, the quality, the
 * shape, sound — and shows what it will cost including the retry, so the
 * second charge is never a surprise. Closing the modal does not stop the
 * film; the page says when it is ready.
 */
export function VideoWalkthroughModal({
  open,
  onClose,
  canvasId,
  canvasName,
  wedding,
  look,
  themeLabel,
}: {
  readonly open: boolean
  readonly onClose: () => void
  readonly canvasId: string
  readonly canvasName: string
  /** The wedding the venue belongs to, for the sentence a share travels with. */
  readonly wedding: string | null
  /** The dressed look in the frame: the film's first frame. */
  readonly look: { readonly id: string; readonly url: string; readonly width: number; readonly height: number } | null
  readonly themeLabel: string | null
}): React.JSX.Element | null {
  const isMobile = useIsMobile()
  const capabilities = useVisualiseVideoStore((state) => state.capabilities)
  const estimate = useVisualiseVideoStore((state) => state.estimate)
  const active = useVisualiseVideoStore((state) => state.active)
  const busy = useVisualiseVideoStore((state) => state.busy)
  const error = useVisualiseVideoStore((state) => state.error)
  const remembered = useVisualiseVideoStore((state) => state.remembered)
  const { create, loadEstimate, remember, clearError } = useVisualiseVideoStore()

  const caps: VideoCapabilities | null = capabilities
  const [settings, setSettings] = useState<VideoSettings | null>(null)

  // Opening reads the model's own options; nothing is offered that it cannot do.
  useEffect(() => {
    if (!open || !caps) return
    setSettings((current) => current ?? defaultSettings(caps, look, remembered))
  }, [open, caps, look, remembered])

  useEffect(() => {
    if (open && settings) void loadEstimate(settings)
  }, [open, settings, loadEstimate])

  const close = useCallback(() => {
    clearError()
    onClose()
  }, [clearError, onClose])

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, close])

  if (!open) return null

  // The moment the API has the film — still queued, seconds before the worker
  // picks it up — the modal turns to the progress face. Waiting for "generating"
  // left the form sitting there, button and all, for a tick of the worker.
  const body = active ? <Result video={active} canvasName={canvasName} wedding={wedding} themeLabel={themeLabel} onAgain={() => useVisualiseVideoStore.setState({ active: null })} /> : null

  const generate = async (): Promise<void> => {
    if (!settings || !look) return
    remember(settings)
    await create(canvasId, { outputId: look.id, ...settings })
  }

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink-950/70 backdrop-blur-sm md:items-center" role="dialog" aria-modal="true" aria-label="Video walkthrough">
      <div className={`anim-rise flex w-full flex-col overflow-hidden border border-ink-700 bg-ink-900 shadow-2xl ${isMobile ? 'max-h-[92vh] rounded-t-2xl' : 'max-h-[calc(100vh-3rem)] max-w-lg rounded-2xl'}`}>
        <header className="flex shrink-0 items-center gap-2 border-b border-ink-700 px-4 py-3">
          <Clapperboard size={16} className="text-amber-400" />
          <h2 className="flex-1 text-[13.5px] font-semibold text-slate-100">Video walkthrough</h2>
          <button type="button" onClick={close} aria-label="Close" className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-ink-800 hover:text-slate-100">
            <X size={16} />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {body ?? (
            <div className="flex flex-col gap-4">
              {/* What it starts from. No picker: the canvas already chose. */}
              <div className="flex items-center gap-3">
                {look ? <img src={look.url} alt="" className="h-14 w-20 shrink-0 rounded-lg border border-ink-700 object-cover" /> : null}
                <div className="min-w-0">
                  <p className="truncate text-[12.5px] text-slate-200">{themeLabel ?? 'This look'}</p>
                  <p className="text-[11.5px] text-slate-500">The video starts from this image.</p>
                </div>
              </div>

              {/* The one shot there is, said rather than asked. */}
              <div className="flex gap-3 rounded-lg border border-ink-700 bg-ink-950 px-3 py-2.5">
                <Footprints size={15} className="mt-0.5 shrink-0 text-amber-400" />
                <div className="min-w-0 text-[12.5px] leading-snug">
                  <p className="text-slate-200">A slow walk through the whole venue, as if filmed there today.</p>
                  <p className="text-[11.5px] text-slate-500">The camera starts at this image and walks in, showing every side of the room. Nothing in the image is cut off.</p>
                </div>
              </div>

              {caps && settings ? (
                <div className="flex flex-wrap gap-3">
                  <Setting label="Length">
                    <SegmentedControl
                      label="Length"
                      size="sm"
                      options={caps.durations.map((seconds) => ({ id: String(seconds), label: `${seconds}s` }))}
                      value={String(settings.durationSeconds)}
                      onChange={(value) => setSettings({ ...settings, durationSeconds: Number(value) })}
                    />
                  </Setting>
                  <Setting label="Quality">
                    <SegmentedControl
                      label="Quality"
                      size="sm"
                      options={caps.resolutions.map((entry) => ({ id: entry, label: entry }))}
                      value={settings.resolution}
                      onChange={(value) => setSettings({ ...settings, resolution: value })}
                    />
                  </Setting>
                  <Setting label="Format">
                    <SegmentedControl
                      label="Format"
                      size="sm"
                      options={caps.aspects.map((entry) => ({ id: entry, label: entry === '9:16' ? 'Portrait' : 'Landscape' }))}
                      value={settings.aspect}
                      onChange={(value) => setSettings({ ...settings, aspect: value })}
                    />
                  </Setting>
                  {caps.audio ? (
                    <Setting label="Sound">
                      <SegmentedControl
                        label="Sound"
                        size="sm"
                        options={[
                          { id: 'off', label: 'Off' },
                          { id: 'on', label: 'On' },
                        ]}
                        value={settings.audio ? 'on' : 'off'}
                        onChange={(value) => setSettings({ ...settings, audio: value === 'on' })}
                      />
                    </Setting>
                  ) : null}
                </div>
              ) : (
                <p className="text-[12px] text-slate-500">Reading what this server can film…</p>
              )}

              {error ? (
                <p className="flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-[12px] text-red-200">
                  <TriangleAlert size={14} className="mt-px shrink-0" /> <span className="flex-1">{error}</span>
                </p>
              ) : null}
            </div>
          )}
        </div>

        {body ? null : (
          <footer className="flex shrink-0 items-center gap-2 border-t border-ink-700 p-3">
            <button
              type="button"
              onClick={() => void generate()}
              disabled={busy || !settings || !look}
              className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-lg bg-amber-400 px-4 text-[13px] font-semibold text-ink-950 transition hover:bg-amber-300 active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-ink-800 disabled:text-slate-500"
            >
              {busy ? <LoaderCircle size={15} className="animate-spin" /> : <Clapperboard size={15} />}
              {busy ? 'Starting…' : 'Generate walkthrough'}
              <span className="rounded-full bg-ink-950/15 px-2 py-0.5 text-[11px] font-medium">{formatVideoEstimate(estimate)}</span>
            </button>
          </footer>
        )}
      </div>
    </div>,
    document.body,
  )
}

function Setting({ label, children }: { readonly label: string; readonly children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-[10.5px] tracking-wider text-slate-500 uppercase">{label}</span>
      {children}
    </div>
  )
}

/** The film being made, and then the film. */
function Result({ video, canvasName, wedding, themeLabel, onAgain }: {
  readonly video: VisualiseVideoSummary
  readonly canvasName: string
  readonly wedding: string | null
  readonly themeLabel: string | null
  readonly onAgain: () => void
}): React.JSX.Element {
  const stage = stageIndexOf(video.status)
  const verdict = verdictLine(video.check)

  if (isRunning(video)) {
    return (
      <div className="flex flex-col gap-3">
        <div className="relative overflow-hidden rounded-xl border border-ink-700">
          {video.posterUrl ? <img src={video.posterUrl} alt="" className="max-h-[40vh] w-full object-contain opacity-60" /> : null}
          <div className="scan-shimmer absolute inset-0" />
        </div>
        <div className="flex flex-col gap-1.5">
          {VIDEO_STAGES.map((entry, index) => (
            <span key={entry.status} className={`flex items-center gap-2 text-[12.5px] ${index < stage ? 'text-emerald-300' : index === stage ? 'text-amber-200' : 'text-slate-500'}`}>
              {index < stage ? <Check size={13} /> : index === stage ? <LoaderCircle size={13} className="animate-spin" /> : <span className="h-1.5 w-1.5 rounded-full bg-ink-600" />}
              {entry.label}
            </span>
          ))}
        </div>
        <p className="text-[11.5px] text-slate-500">{etaFor(video.durationSeconds)}. You can close this — it carries on, and we will tell you when it is ready.</p>
      </div>
    )
  }

  if (video.status === 'failed' || !video.url) {
    return (
      <div className="flex flex-col gap-3">
        <p className="flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2.5 text-[12.5px] text-red-200">
          <TriangleAlert size={15} className="mt-px shrink-0" /> <span className="flex-1">{video.error ?? 'The walkthrough did not finish.'}</span>
        </p>
        <button type="button" onClick={onAgain} className="flex min-h-[40px] items-center justify-center gap-2 rounded-lg bg-amber-400 px-4 text-[13px] font-semibold text-ink-950">
          <RefreshCw size={14} /> Try again
        </button>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-3">
      <video src={video.url} poster={video.posterUrl ?? undefined} controls playsInline muted autoPlay className="max-h-[55vh] w-full rounded-xl border border-ink-700 bg-ink-950 object-contain" />
      <p className={`flex items-start gap-2 text-[12px] ${verdict.tone === 'good' ? 'text-emerald-300' : verdict.tone === 'warn' ? 'text-amber-200' : 'text-slate-500'}`}>
        {verdict.tone === 'good' ? <Check size={14} className="mt-px shrink-0" /> : verdict.tone === 'warn' ? <TriangleAlert size={14} className="mt-px shrink-0" /> : null}
        <span className="flex-1">{verdict.text}</span>
      </p>
      <p className="text-[11.5px] text-slate-500">{provenanceOf(video)}</p>
      <div className="flex flex-wrap gap-2">
        <a
          href={api.videoFileUrl(video.id)}
          download={videoFileName(canvasName, themeLabel, video.completedAt ?? video.createdAt)}
          className="flex min-h-[40px] flex-1 items-center justify-center gap-2 rounded-lg bg-amber-400 px-4 text-[13px] font-semibold text-ink-950 transition hover:bg-amber-300"
        >
          <Download size={14} /> Download
        </a>
        <ShareButton
          subject={{ kind: 'walkthrough', venue: canvasName, wedding, theme: themeLabel }}
          ready={!!video.url}
          shareKey={video.id}
          createShare={() => api.shareVideo(video.id).then((share) => ({ id: share.id, url: share.url })).catch(() => null)}
          iconSize={14}
          label="Share"
          className="flex min-h-[40px] items-center gap-1.5 rounded-lg border border-ink-700 px-3 text-[12.5px] text-slate-200 transition hover:border-amber-400/60 disabled:opacity-40"
        />
        <button type="button" onClick={onAgain} className="flex min-h-[40px] items-center gap-1.5 rounded-lg border border-ink-700 px-3 text-[12.5px] text-slate-200 transition hover:border-amber-400/60">
          <RefreshCw size={14} /> Make another
        </button>
      </div>
    </div>
  )
}
