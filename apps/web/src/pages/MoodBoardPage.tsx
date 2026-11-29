import { useEffect, useMemo, useState } from 'react'
import type { CSSProperties } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  ArrowLeft,
  Eye,
  Image as ImageIcon,
  LoaderCircle,
  Palette,
  RefreshCw,
  ScanSearch,
  Trash2,
  TriangleAlert,
} from 'lucide-react'
import type { MoodBoardObjectSummary, MoodBoardSummary, ScanStatus } from '@venue/shared'
import { DECOR_CATEGORIES, SCAN_IN_PROGRESS } from '@venue/shared'
import { PageHeader } from '../components/ui/PageHeader'
import { PdfViewer, formatFileSize } from '../components/ui/PdfViewer'
import type { PdfViewerDoc } from '../components/ui/PdfViewer'
import { api, apiErrorMessage } from '../api/client'
import { useMoodBoardScanStore } from '../store/useMoodBoardScanStore'

/** What each step of a pass is called, in the order a person would describe it. */
const STEP_LABEL: Record<ScanStatus, string> = {
  pending: 'Queued',
  rendering: 'Reading the pages',
  detecting: 'Looking for objects',
  segmenting: 'Cutting them out',
  ready: 'Done',
  failed: 'Stopped',
}

/**
 * A swatch's share of the page.
 *
 * Rounded to whole percent everywhere except the bottom, where a colour that
 * covers a fraction of a percent would otherwise read as covering none of it.
 */
function share(weight: number): string {
  const percent = weight * 100
  if (percent >= 1) return `${Math.round(percent)}%`
  return percent > 0 ? '<1%' : '0%'
}

function categoryLabel(id: string): string {
  return DECOR_CATEGORIES.find((entry) => entry.id === id)?.label ?? id
}

/** `[w, d, h]` metres as something readable, or nothing when the model would not say. */
function sizeLabel(size: readonly number[]): string | null {
  const [w = 0, d = 0, h = 0] = size
  if (w <= 0 && d <= 0 && h <= 0) return null
  const one = (n: number): string => (n >= 1 ? n.toFixed(1) : n.toFixed(2))
  return `${one(w)} × ${one(d)} × ${one(h)} m`
}

/**
 * One mood board: the colours it yielded, and the objects the scanner found
 * on its pages.
 *
 * The board's palette already existed and was only ever shown as eight small
 * chips in a grid; here it is the reference it was always meant to be. The
 * objects below it are candidates, not catalogue pieces — nothing has been
 * matched against anything, because the point is what this board shows.
 */
export function MoodBoardPage(): React.JSX.Element {
  const { id = '' } = useParams<{ id: string }>()
  const scan = useMoodBoardScanStore((state) => state.scan)
  const status = useMoodBoardScanStore((state) => state.status)
  const error = useMoodBoardScanStore((state) => state.error)
  const starting = useMoodBoardScanStore((state) => state.starting)
  const load = useMoodBoardScanStore((state) => state.load)
  const start = useMoodBoardScanStore((state) => state.start)
  const removeObject = useMoodBoardScanStore((state) => state.removeObject)
  const stop = useMoodBoardScanStore((state) => state.stop)

  const [board, setBoard] = useState<MoodBoardSummary | null>(null)
  const [boardError, setBoardError] = useState<string | null>(null)
  const [viewing, setViewing] = useState<PdfViewerDoc | null>(null)

  useEffect(() => {
    if (!id) return
    let cancelled = false
    api
      .getMoodBoard(id)
      .then((detail) => {
        if (!cancelled) setBoard(detail)
      })
      .catch((cause: unknown) => {
        if (!cancelled) setBoardError(apiErrorMessage(cause))
      })
    void load(id)
    return () => {
      cancelled = true
      // A poll that outlives its page is a request every few seconds forever.
      stop()
    }
  }, [id, load, stop])

  const objects = scan?.objects ?? []
  const running = scan !== null && SCAN_IN_PROGRESS.includes(scan.status)
  const swatches = useMemo(() => board?.swatches ?? [], [board])

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-5xl px-6 py-8 sm:px-8 sm:py-10">
        <Link
          to="/themes"
          className="anim-fade mb-4 inline-flex min-h-[44px] items-center gap-1.5 text-[13px] text-slate-400 transition hover:text-slate-200"
        >
          <ArrowLeft size={15} /> Mood boards
        </Link>

        <PageHeader
          icon={Palette}
          title={board?.name ?? 'Mood board'}
          subtitle={
            board
              ? `${board.pageCount} page${board.pageCount === 1 ? '' : 's'} · ${board.fileName}${board.fileSize ? ` · ${formatFileSize(board.fileSize)}` : ''}`
              : 'Loading…'
          }
        >
          <div className="anim-rise flex flex-wrap items-center gap-2">
            {board?.hasFile ? (
              <button
                type="button"
                onClick={() =>
                  setViewing({
                    title: board.name,
                    subtitle: board.fileName,
                    fileUrl: board.fileUrl,
                    fileName: board.fileName,
                    fallback: <p className="text-[13px] text-slate-400">The original PDF was not archived for this board.</p>,
                  })
                }
                className="flex min-h-[44px] items-center gap-2 rounded-lg border border-ink-700 px-3.5 text-[12.5px] text-slate-300 transition hover:border-slate-500"
              >
                <Eye size={15} /> View pages
              </button>
            ) : null}
            <button
              type="button"
              disabled={running || starting}
              onClick={() => void start(id)}
              className="flex min-h-[44px] items-center gap-2 rounded-lg bg-amber-400 px-3.5 text-[12.5px] font-semibold text-ink-950 transition hover:bg-amber-300 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {running || starting ? <LoaderCircle size={15} className="animate-spin" /> : <RefreshCw size={15} />}
              {scan ? 'Scan again' : 'Scan for objects'}
            </button>
          </div>
        </PageHeader>

        {boardError ? <Note message={boardError} /> : null}
        {error ? <Note message={error} /> : null}

        {swatches.length > 0 ? (
          <section className="anim-rise anim-stagger mt-8" style={{ '--i': 1 } as CSSProperties}>
            <h2 className="text-[11px] font-semibold tracking-wider text-slate-500 uppercase">Colour scheme</h2>
            <div className="mt-3 flex flex-wrap gap-2">
              {swatches.map((swatch) => (
                <div
                  key={swatch.hex}
                  className="flex items-center gap-2 rounded-lg border border-ink-700 bg-ink-900 py-1.5 pr-3 pl-1.5"
                >
                  <span
                    aria-hidden="true"
                    className="h-7 w-7 shrink-0 rounded-md border border-black/30"
                    style={{ backgroundColor: swatch.hex }}
                  />
                  <span className="leading-tight">
                    <span className="block font-mono text-[11.5px] text-slate-200">{swatch.hex}</span>
                    <span className="block text-[10.5px] text-slate-500">{share(swatch.weight)}</span>
                  </span>
                </div>
              ))}
            </div>
          </section>
        ) : null}

        <section className="mt-9">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-[11px] font-semibold tracking-wider text-slate-500 uppercase">
              Objects {objects.length > 0 ? <span className="text-slate-600">· {objects.length}</span> : null}
            </h2>
            {/* Phase 2 puts "generate all" here, beside the count. */}
          </div>

          {running ? <Progress status={scan.status} scanned={scan.pagesScanned} target={scan.pageTarget} found={objects.length} /> : null}

          {scan?.status === 'failed' && scan.error ? <Note message={scan.error} /> : null}

          {objects.length > 0 ? (
            <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {objects.map((object, index) => (
                <ObjectCard key={object.id} object={object} index={index} onRemove={() => void removeObject(id, object.id)} />
              ))}
            </div>
          ) : null}

          {!running && objects.length === 0 && status !== 'loading' ? (
            <div className="anim-rise mt-4 flex flex-col items-center gap-3 rounded-xl border border-dashed border-ink-700 py-14 text-center">
              <ScanSearch size={24} className="text-slate-500" />
              <p className="text-[14px] font-medium text-slate-200">
                {scan ? 'No objects found on this board' : 'This board has not been scanned'}
              </p>
              <p className="max-w-sm text-[12.5px] text-slate-500">
                {scan
                  ? 'The pages may be colour and texture rather than objects, which is a perfectly good mood board — just not one with furniture in it.'
                  : 'A scan reads every page and cuts out each object it can see clearly.'}
              </p>
              <button
                type="button"
                disabled={starting}
                onClick={() => void start(id)}
                className="mt-1 flex min-h-[44px] items-center gap-2 rounded-lg bg-amber-400 px-4 text-[13px] font-semibold text-ink-950 transition hover:bg-amber-300 disabled:opacity-50"
              >
                {starting ? <LoaderCircle size={15} className="animate-spin" /> : <ScanSearch size={15} />}
                {scan ? 'Scan again' : 'Scan for objects'}
              </button>
            </div>
          ) : null}

          {status === 'loading' ? (
            <p className="mt-4 flex items-center gap-2 text-[13px] text-slate-500">
              <LoaderCircle size={15} className="animate-spin" /> Loading…
            </p>
          ) : null}
        </section>

        <PdfViewer doc={viewing} onClose={() => setViewing(null)} />
      </div>
    </div>
  )
}

function Note({ message }: { readonly message: string }): React.JSX.Element {
  return (
    <p className="anim-rise mt-5 flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2.5 text-[12.5px] text-red-200">
      <TriangleAlert size={15} className="mt-px shrink-0" /> {message}
    </p>
  )
}

/** Where the pass has got to, in pages rather than a fake percentage. */
function Progress({
  status,
  scanned,
  target,
  found,
}: {
  readonly status: ScanStatus
  readonly scanned: number
  readonly target: number
  readonly found: number
}): React.JSX.Element {
  const share = target > 0 ? Math.min(1, scanned / target) : 0
  return (
    <div className="anim-rise mt-4 rounded-xl border border-ink-700 bg-ink-900 p-4">
      <p className="flex items-center gap-2 text-[13px] text-slate-200">
        <LoaderCircle size={15} className="animate-spin text-amber-400" />
        {STEP_LABEL[status]}
        <span className="text-slate-500">
          · page {Math.min(scanned + 1, Math.max(target, 1))} of {target || '?'}
          {found > 0 ? ` · ${found} found` : ''}
        </span>
      </p>
      <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-ink-950">
        <div
          className="h-full rounded-full bg-amber-400 transition-[width] duration-500 ease-[var(--ease-soft)]"
          style={{ width: `${Math.round(share * 100)}%` }}
        />
      </div>
    </div>
  )
}

function ObjectCard({
  object,
  index,
  onRemove,
}: {
  readonly object: MoodBoardObjectSummary
  readonly index: number
  readonly onRemove: () => void
}): React.JSX.Element {
  const size = sizeLabel(object.estimatedSize)
  const isItem = object.kind === 'item'
  return (
    <article
      style={{ '--i': index } as CSSProperties}
      className={`anim-rise anim-stagger group flex flex-col overflow-hidden rounded-xl border bg-ink-900 transition-all duration-200 ${
        isItem ? 'border-ink-700 hover:border-amber-400/50' : 'border-ink-800 hover:border-ink-600'
      }`}
    >
      {/* The page's own artwork, whole. `shrink-0` and an out-of-flow image
          together: a stretched flex item and an image sized from its parent are
          circular, and the square collapses into whatever shape the picture is. */}
      <div className="relative aspect-square w-full shrink-0 bg-ink-950">
        <img
          src={object.imageUrl}
          alt={object.label}
          loading="lazy"
          className="absolute inset-0 h-full w-full object-contain p-3"
        />
        <span className="absolute top-2 left-2 rounded-md bg-ink-950/85 px-1.5 py-0.5 text-[10.5px] text-slate-300 backdrop-blur">
          p{object.page}
        </span>
        <a
          href={object.imageUrl}
          target="_blank"
          rel="noreferrer"
          title="Open the full-size picture"
          className="absolute top-2 right-2 flex h-8 w-8 items-center justify-center rounded-lg border border-ink-600 bg-ink-950/85 text-slate-400 backdrop-blur transition hover:text-amber-400"
        >
          <ImageIcon size={14} />
        </a>
      </div>

      <div className="flex flex-1 flex-col gap-2 border-t border-ink-700 p-3">
        <h3 className="truncate text-[13px] font-medium text-slate-100" title={object.label}>
          {object.label}
        </h3>
        <p className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
          <span className="rounded-full bg-ink-950 px-2 py-0.5 text-slate-400">{categoryLabel(object.category)}</span>
          {/* A scene is a real reference, not a lesser one — said plainly rather than dimmed. */}
          <span className={`rounded-full px-2 py-0.5 ${isItem ? 'bg-amber-400/10 text-amber-200/80' : 'bg-ink-950 text-slate-500'}`}>
            {isItem ? 'Single piece' : 'In a scene'}
          </span>
          <span className="text-slate-600">{Math.round(object.confidence * 100)}% sure</span>
        </p>
        {size ? <p className="font-mono text-[11px] text-slate-500">{size}</p> : null}
        {object.note ? <p className="line-clamp-2 text-[11px] leading-snug text-slate-500">{object.note}</p> : null}

        <div className="mt-auto flex items-center justify-between gap-2 pt-1">
          {/* Phase 2 puts the generate button here. */}
          <span />
          <button
            type="button"
            onClick={onRemove}
            aria-label={`Remove ${object.label}`}
            className="flex min-h-[44px] items-center gap-1 px-1.5 text-[11px] text-slate-600 transition hover:text-red-300"
          >
            <Trash2 size={13} /> Remove
          </button>
        </div>
      </div>
    </article>
  )
}
