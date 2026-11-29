import { useState } from 'react'
import { ChevronDown, Clapperboard, Download, LoaderCircle, Play, Trash2, Undo2 } from 'lucide-react'
import type { VisualiseVideoSummary } from '@venue/shared'
import { api } from '../../api/client'
import { formatWhen } from '../../utils/aiUsageFormat'
import { VIDEO_STAGES, isRunning, stageIndexOf, verdictLine, videoFileName } from '../../utils/visualiseVideo'
import { ShareButton } from './ShareButton'

/**
 * Every walkthrough this canvas has, folded away until asked for.
 *
 * The same disclosure as the brief beside it, because it is the same kind of
 * thing: not part of the work, but part of the record. A film still being
 * made is listed too, with the stage it is at, so closing the modal never
 * loses track of it.
 */
export function VideoHistory({
  videos,
  canvasName,
  wedding,
  onPlay,
  onDelete,
  onRestore,
}: {
  readonly videos: readonly VisualiseVideoSummary[]
  readonly canvasName: string
  /** The wedding the venue belongs to, for the sentence a share travels with. */
  readonly wedding: string | null
  readonly onPlay: (video: VisualiseVideoSummary) => void
  readonly onDelete: (video: VisualiseVideoSummary) => void
  readonly onRestore: (video: VisualiseVideoSummary) => void
}): React.JSX.Element | null {
  const [open, setOpen] = useState(false)
  const [undo, setUndo] = useState<VisualiseVideoSummary | null>(null)
  if (videos.length === 0) return null

  return (
    <section className="shrink-0 rounded-xl border border-ink-700 bg-ink-900">
      <button type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open} className="flex min-h-[40px] w-full items-center gap-2 px-3.5 text-left text-[12.5px] text-slate-300 hover:bg-ink-800/50">
        <ChevronDown size={14} className={`text-slate-500 transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
        <Clapperboard size={13} className="text-slate-500" />
        <span className="font-medium text-slate-100">Videos ({videos.length})</span>
        <span className="truncate text-slate-500">— walkthroughs of this venue</span>
      </button>

      {open ? (
        <div className="anim-fade flex flex-col gap-2 border-t border-ink-700 p-3">
          {undo ? (
            <p className="flex items-center gap-2 rounded-lg border border-ink-700 bg-ink-950 px-3 py-2 text-[12px] text-slate-300">
              <span className="flex-1">Walkthrough removed.</span>
              <button
                type="button"
                onClick={() => {
                  onRestore(undo)
                  setUndo(null)
                }}
                className="flex items-center gap-1 text-amber-300 hover:text-amber-200"
              >
                <Undo2 size={13} /> Undo
              </button>
            </p>
          ) : null}

          {videos.map((video) => {
            const running = isRunning(video)
            const verdict = verdictLine(video.check)
            return (
              <article key={video.id} className="flex items-center gap-3 rounded-lg border border-ink-700 bg-ink-950 p-2">
                <button type="button" onClick={() => onPlay(video)} className="relative h-12 w-16 shrink-0 overflow-hidden rounded-md border border-ink-700">
                  {video.posterUrl ? <img src={video.posterUrl} alt="" className="h-full w-full object-cover" /> : null}
                  <span className="absolute inset-0 flex items-center justify-center bg-ink-950/40 text-slate-100">
                    {running ? <LoaderCircle size={14} className="animate-spin" /> : <Play size={14} />}
                  </span>
                </button>

                <div className="min-w-0 flex-1">
                  <p className="truncate text-[12px] text-slate-200">Walk through the venue</p>
                  <p className="flex items-center gap-1.5 truncate text-[11px] text-slate-500">
                    <span
                      aria-hidden
                      className={`h-1.5 w-1.5 rounded-full ${verdict.tone === 'good' ? 'bg-emerald-400' : verdict.tone === 'warn' ? 'bg-amber-400' : 'bg-ink-600'}`}
                    />
                    {running ? (VIDEO_STAGES[Math.max(0, stageIndexOf(video.status))]?.label ?? 'Working') : `${video.durationSeconds}s · ${video.resolution} · ${video.aspect === '9:16' ? 'portrait' : 'landscape'}`}
                    {' · '}
                    {formatWhen(video.createdAt)}
                  </p>
                </div>

                {video.url ? (
                  <ShareButton
                    subject={{ kind: 'walkthrough', venue: canvasName, wedding, theme: null }}
                    ready
                    shareKey={video.id}
                    createShare={() => api.shareVideo(video.id).then((share) => ({ id: share.id, url: share.url })).catch(() => null)}
                    iconSize={14}
                    up
                    className="flex h-9 w-9 items-center justify-center rounded-md text-slate-400 transition hover:bg-ink-800 hover:text-slate-100"
                  />
                ) : null}
                {video.url ? (
                  <a
                    href={api.videoFileUrl(video.id)}
                    download={videoFileName(canvasName, null, video.completedAt ?? video.createdAt)}
                    aria-label="Download"
                    className="flex h-9 w-9 items-center justify-center rounded-md text-slate-400 transition hover:bg-ink-800 hover:text-slate-100"
                  >
                    <Download size={14} />
                  </a>
                ) : null}
                <button
                  type="button"
                  onClick={() => {
                    onDelete(video)
                    setUndo(video)
                  }}
                  aria-label="Remove"
                  className="flex h-9 w-9 items-center justify-center rounded-md text-slate-500 transition hover:bg-ink-800 hover:text-red-300"
                >
                  <Trash2 size={14} />
                </button>
              </article>
            )
          })}
        </div>
      ) : null}
    </section>
  )
}
