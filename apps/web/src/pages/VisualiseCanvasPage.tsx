import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, ChevronDown, Clapperboard, Download, Eraser, LoaderCircle, RefreshCw, Sparkles, TriangleAlert, Wand2, X } from 'lucide-react'
import type { BaseImage, StyleSource, VisualisationDetail, VisualiseCanvasDetail } from '@venue/shared'
import { VISUALISE_NOTES_MAX, presetById } from '@venue/shared'
import { api } from '../api/client'
import { useIsMobile } from '../hooks/useBreakpoint'
import { BriefPanel } from '../components/ui/BriefPanel'
import { CanvasFrame, Variations } from '../components/ui/CanvasFrame'
import { VideoHistory } from '../components/ui/VideoHistory'
import { VideoWalkthroughModal } from '../components/ui/VideoWalkthroughModal'
import { FunctionAreaControl } from '../components/ui/FunctionAreaControl'
import { RouteFallback } from '../components/ui/Skeleton'
import { ShareButton } from '../components/ui/ShareButton'
import { ThemeRail } from '../components/ui/ThemeRail'
import { useMoodBoardsStore } from '../store/useMoodBoardsStore'
import { cleaning as isCleaning, running, useVisualiseStore } from '../store/useVisualiseStore'
import { useVisualiseVideoStore } from '../store/useVisualiseVideoStore'
import { walkthroughBlockedReason } from '../utils/visualiseVideo'
import { activeRunFor, hasSource, themeParamFor } from '../utils/styleSource'
import { briefStillHolds as briefHolds, downloadName, formatActionCost, formatCleanCost, formatEstimate, formatEstimateCeiling, readyThemeIds, themeName } from '../utils/visualiseCanvas'

/**
 * The canvas: one venue photo, a rail of themes or one reference photo, and
 * the result in the photo's place with a divider to compare.
 *
 * Everything happens on this screen. The source — a board or a reference — is
 * remembered on the canvas; with boards the theme is the URL's `themeId`, so
 * a canvas can be linked with its look, and with a reference the parameter is
 * dropped because the photo lives on the canvas. A source with a run already
 * on this canvas shows it at once, and Generate is the only thing that spends
 * — Clean venue apart, which strips a decorated photo back to the bare room
 * on request and never on its own.
 *
 * Keys: ←/→ move between looks (or the divider, when its handle has focus),
 * Enter generates.
 */
export function VisualiseCanvasPage(): React.JSX.Element {
  const { id = '' } = useParams<{ id: string }>()
  const [params, setParams] = useSearchParams()
  const isMobile = useIsMobile()

  const canvas = useVisualiseStore((state) => state.canvas)
  const folders = useVisualiseStore((state) => state.folders)
  const canvasStatus = useVisualiseStore((state) => state.canvasStatus)
  const canvasError = useVisualiseStore((state) => state.canvasError)
  const busy = useVisualiseStore((state) => state.busy)
  const estimate = useVisualiseStore((state) => state.estimate)
  const uploadProgress = useVisualiseStore((state) => state.uploadProgress)
  const { openCanvas, stop, watch, watchClean, generate, regenerate, retryOutput, rebrief, updateCanvas, uploadReference, clean, loadEstimate, loadFolders, clearError } = useVisualiseStore()

  const boards = useMoodBoardsStore((state) => state.items)
  const boardsStatus = useMoodBoardsStore((state) => state.status)
  const loadBoards = useMoodBoardsStore((state) => state.load)

  const themeId = params.get('themeId')
  const [outputIndex, setOutputIndex] = useState(0)
  // The divider, kept here so it holds its place across looks, themes and sources.
  const [compare, setCompare] = useState(0.5)
  const [dismissedSuggestion, setDismissedSuggestion] = useState<string | null>(null)
  // The user's words to the stylist. Optional; they outrank the theme. Shown
  // back from the run on screen until the user types their own.
  const [notes, setNotes] = useState('')
  const [notesTouched, setNotesTouched] = useState(false)

  const videoCapabilities = useVisualiseVideoStore((state) => state.capabilities)
  const videos = useVisualiseVideoStore((state) => state.videos)
  const announced = useVisualiseVideoStore((state) => state.announced)
  const { loadCapabilities, loadVideos, open: openVideo, dismissNotice, archive: archiveVideo, restore: restoreVideo, stop: stopVideos } = useVisualiseVideoStore()
  const [videoOpen, setVideoOpen] = useState(false)

  useEffect(() => {
    void openCanvas(id)
    void loadBoards()
    // Only so a shared look can name the wedding it belongs to.
    void loadFolders()
    void loadEstimate()
    void loadCapabilities()
    void loadVideos(id)
    return () => {
      stop()
      stopVideos()
    }
  }, [id, openCanvas, loadBoards, loadFolders, loadEstimate, loadCapabilities, loadVideos, stop, stopVideos])

  const open: VisualiseCanvasDetail | null = canvas?.id === id ? canvas : null
  const source: StyleSource = open?.source ?? 'moodboard'
  const active: VisualisationDetail | null = useMemo(() => (open ? activeRunFor(open.runs, source, themeId) : null), [open, source, themeId])
  const ready = useMemo(() => (open ? readyThemeIds(open.runs) : new Set<string>()), [open])
  const theme = source === 'reference' ? 'Reference photo' : themeName(themeId, boards)
  const cleaningNow = isCleaning(open)

  // The active run is polled while it is under way, and only then; the clean job likewise.
  useEffect(() => {
    watch(active && running(active) ? active.id : null)
  }, [active, watch])
  useEffect(() => {
    watchClean(open && cleaningNow ? open.id : null)
  }, [open, cleaningNow, watchClean])

  // A different run: back to the first look. The divider stays where it was.
  useEffect(() => {
    setOutputIndex(0)
  }, [active?.id])

  // What the run on screen was told, unless the user is mid-sentence.
  useEffect(() => {
    if (!notesTouched) setNotes(active?.notes ?? '')
  }, [active?.id, active?.notes, notesTouched])

  const writeTheme = useCallback(
    (next: string | null) => {
      setParams((current) => {
        const params = new URLSearchParams(current)
        if (next) params.set('themeId', next)
        else params.delete('themeId')
        return params
      })
    },
    [setParams],
  )

  const selectTheme = useCallback(
    (nextId: string) => {
      writeTheme(nextId)
      if (!open) return
      // Picking a theme is picking boards as the source; a preset also knows what it is for.
      const preset = presetById(nextId)
      const patch = {
        ...(open.source !== 'moodboard' ? { source: 'moodboard' as const } : {}),
        ...(preset?.eventFunction && preset.eventFunction !== open.eventFunction ? { eventFunction: preset.eventFunction } : {}),
      }
      if (Object.keys(patch).length > 0) void updateCanvas(open.id, patch)
    },
    [writeTheme, open, updateCanvas],
  )

  const selectSource = useCallback(
    (next: StyleSource) => {
      if (!open || next === open.source) return
      void updateCanvas(open.id, { source: next })
      writeTheme(themeParamFor(next, themeId, open.runs))
    },
    [open, themeId, updateCanvas, writeTheme],
  )

  const inFlight = running(active)
  const hasLook = active?.status === 'ready' && active.outputs.length > 0
  /**
   * The look on screen, which is the one a share points at.
   *
   * The look itself and never the cleaned room: a bare hall sent to a couple
   * says nothing. Null until there is one, which is what disables Share.
   */
  const canvasId = open?.id ?? null
  const wedding = folders.find((folder) => folder.id === open?.folderId)?.name ?? null
  const shareOutputId = hasLook && active ? (active.outputs[Math.min(outputIndex, active.outputs.length - 1)]?.id ?? null) : null
  // The same source, the same answers, the same words: the brief still holds, so only the render is paid for again.
  const briefStillHolds = !!open && briefHolds(active, open, notes)
  const canGenerate = !!open && hasSource(source, open.referenceUrl, themeId) && !busy && !inFlight && !cleaningNow

  const run = useCallback(async () => {
    if (!open || !canGenerate) return
    if (briefStillHolds && active) await regenerate(active.id)
    else await generate(open.id, source === 'reference' ? null : themeId, { eventFunction: open.eventFunction, areaKind: open.areaKind, notes })
  }, [open, canGenerate, briefStillHolds, active, regenerate, generate, source, themeId, notes])

  const retry = useCallback(async () => {
    if (!active || !open) return
    // A brief survived the failure: render again. None did: the whole run again.
    if (active.brief) await regenerate(active.id)
    else await generate(open.id, active.themeId, { eventFunction: active.eventFunction, areaKind: active.areaKind })
  }, [active, open, regenerate, generate])

  // Keys, unless a field or the divider's handle has focus (the handle stops its own arrows).
  useEffect(() => {
    const typing = (target: EventTarget | null): boolean => target instanceof HTMLElement && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
    const onKeyDown = (event: KeyboardEvent): void => {
      if (typing(event.target) || event.metaKey || event.ctrlKey || event.altKey) return
      if (event.key === 'ArrowRight' && hasLook && active) setOutputIndex((i) => Math.min(active.outputs.length - 1, i + 1))
      else if (event.key === 'ArrowLeft' && hasLook) setOutputIndex((i) => Math.max(0, i - 1))
      else if (event.key === 'Enter' && canGenerate) {
        event.preventDefault()
        void run()
      } else if (event.key === 'v' || event.key === 'V') {
        // Only when there is something to film; the button says why when there is not.
        if (hasLook) setVideoOpen(true)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [hasLook, active, canGenerate, run])

  /**
   * The public link for the look on screen, made on first reach for Share.
   *
   * Identified by the look rather than the canvas, so each variation gets its
   * own link and the recipient sees the one that was actually shared.
   */
  const createShare = useCallback(async (): Promise<{ id: string; url: string } | null> => {
    if (!canvasId || !shareOutputId) return null
    try {
      const share = await api.shareLook(canvasId, shareOutputId)
      return { id: share.id, url: share.url }
    } catch {
      return null
    }
    // The canvas object itself changes on every poll; the identity that
    // matters is which look is on screen, because that is the cache the
    // button keeps.
  }, [canvasId, shareOutputId])

  /**
   * The render as a file, for a phone that can put one in the share sheet.
   *
   * Through the API rather than the bucket: the bucket is another origin and
   * sends no cross-origin header, so its bytes cannot be read here. The same
   * route Download uses already proxies them, same origin, with the filename
   * Download would have saved.
   */
  const fetchLookFile = useCallback(async (signal: AbortSignal): Promise<File | null> => {
    if (!canvasId || !shareOutputId) return null
    const name = downloadName(open?.name ?? 'venue', theme, outputIndex)
    const response = await fetch(api.visualiseFileUrl(canvasId, shareOutputId, name), { credentials: 'include', signal })
    if (!response.ok) return null
    const blob = await response.blob()
    return new File([blob], name, { type: blob.type || 'image/jpeg' })
  }, [canvasId, shareOutputId, open?.name, theme, outputIndex])

  const download = useCallback(() => {
    const output = hasLook && active ? (active.outputs[Math.min(outputIndex, active.outputs.length - 1)] ?? null) : null
    if (!open || (!output && !open.cleanedUrl)) return
    const name = downloadName(open.name, output ? theme : 'cleaned', output ? outputIndex : 0)
    // Through the API, which answers as an attachment. Straight at the bucket
    // the browser would only ever open the photo in a tab: it is another
    // origin, so `download` on the link is ignored and the bytes cannot be
    // read to make one.
    const a = Object.assign(document.createElement('a'), { href: api.visualiseFileUrl(open.id, output?.id, name), download: name })
    a.click()
  }, [hasLook, active, outputIndex, open, theme])

  if (!open) {
    if (canvasStatus === 'error') {
      return (
        <div className="mx-auto max-w-3xl px-6 py-10">
          <p className="flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2.5 text-[12.5px] text-red-200"><TriangleAlert size={15} className="mt-px shrink-0" /> {canvasError ?? 'This canvas could not be loaded.'}</p>
          <Link to="/visualise" className="mt-4 inline-block text-[13px] text-amber-300 hover:underline">Back to canvases</Link>
        </div>
      )
    }
    return <RouteFallback />
  }

  const generateLabel = inFlight ? 'Generating…' : hasLook ? 'Regenerate' : 'Generate'
  const cost = briefStillHolds ? formatActionCost(estimate, 'regenerate') : formatEstimate(estimate)
  // The ceiling, in the button's tooltip: a look that drifts is rendered once more and judged again.
  const ceiling = formatEstimateCeiling(estimate)
  const hint = !hasSource(source, open.referenceUrl, themeId)
    ? source === 'reference' ? 'Add a reference photo, then Generate' : 'Pick a theme on the right, then Generate'
    : `Generate to see it as ${theme}`
  const cleanCost = formatCleanCost(estimate)
  const canClean = !cleaningNow && !busy && !inFlight
  const suggestion =
    active?.brief?.venueRead.alreadyDecorated && !open.cleanedUrl && dismissedSuggestion !== active.id
      ? { reason: active.brief.venueRead.decoratedReason, cost: cleanCost }
      : null
  const canDownload = hasLook || (open.cleanedUrl !== null && !cleaningNow)

  const notesBox = (
    <StylistNotes
      value={notes}
      onChange={(value) => {
        setNotesTouched(true)
        setNotes(value)
      }}
      onSubmit={() => void run()}
      disabled={inFlight}
    />
  )

  const generateButton = (
    <button
      type="button"
      onClick={() => void run()}
      disabled={!canGenerate}
      title={!hasSource(source, open.referenceUrl, themeId) ? (source === 'reference' ? 'Add a reference photo first' : 'Pick a theme first') : `${generateLabel} (Enter)${ceiling ? ` · ${ceiling}` : ''}`}
      className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-lg bg-amber-400 px-4 text-[13px] font-semibold text-ink-950 shadow-lg shadow-amber-400/20 transition-all duration-200 hover:bg-amber-300 active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-ink-800 disabled:text-slate-500 disabled:shadow-none"
    >
      {busy || inFlight ? <LoaderCircle size={15} className="animate-spin" /> : hasLook ? <RefreshCw size={15} /> : <Wand2 size={15} />}
      {generateLabel}
      <span className={`flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${canGenerate ? 'bg-ink-950/15 text-ink-950' : 'bg-ink-900 text-slate-500'}`}>
        <Sparkles size={10} /> {cost}
      </span>
    </button>
  )

  const cleanButton = (
    <button
      type="button"
      onClick={() => void clean(open.id)}
      disabled={!canClean}
      title={open.cleanedUrl ? 'Clean the original again' : 'Strip the existing decoration and render from the bare room'}
      className="flex min-h-[44px] items-center gap-1.5 rounded-lg border border-ink-700 px-3 text-[12.5px] text-slate-200 transition hover:border-amber-400/60 disabled:cursor-not-allowed disabled:opacity-50 md:min-h-[32px] md:text-[12px]"
    >
      {cleaningNow ? <LoaderCircle size={14} className="animate-spin" /> : <Eraser size={14} />}
      {cleaningNow ? 'Cleaning…' : open.cleanedUrl ? 'Clean again' : 'Clean venue'}
      <span className="flex items-center gap-1 text-[11px] text-slate-500"><Sparkles size={10} className="text-amber-400" /> {cleanCost}</span>
    </button>
  )

  const frame = (
    <CanvasFrame
      venueUrl={open.venueUrl}
      venueSize={{ width: open.venueWidth, height: open.venueHeight }}
      cleanedUrl={open.cleanedUrl}
      baseImage={open.baseImage as BaseImage}
      onBaseImage={(base) => void updateCanvas(open.id, { baseImage: base })}
      cleaning={cleaningNow}
      cleanError={open.cleanStatus === 'failed' ? open.cleanError : null}
      onClean={() => void clean(open.id)}
      run={active}
      outputIndex={outputIndex}
      themeLabel={hasSource(source, open.referenceUrl, themeId) ? theme : null}
      hint={hint}
      onRetry={() => void retry()}
      onRetryLook={
        active?.status === 'ready' && active.outputs.length > 0
          ? () => {
              const look = active.outputs[Math.min(outputIndex, active.outputs.length - 1)]
              if (look) void retryOutput(active.id, look.id)
            }
          : undefined
      }
      busy={busy}
      compare={compare}
      onCompare={setCompare}
      suggestion={suggestion}
      onDismissSuggestion={() => setDismissedSuggestion(active?.id ?? null)}
    />
  )

  const details = active?.brief ? <Details run={active} estimate={estimate} busy={busy} onRebrief={(edited) => void rebrief(active.id, edited)} /> : null

  const error = canvasError ? (
    <p className="anim-rise flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-[12px] text-red-200">
      <TriangleAlert size={14} className="mt-px shrink-0" /> <span className="flex-1">{canvasError}</span>
      <button type="button" onClick={clearError} className="text-red-300 hover:text-red-100">Dismiss</button>
    </p>
  ) : null

  const rail = (
    <ThemeRail
      boards={boards}
      boardsStatus={boardsStatus}
      activeThemeId={source === 'moodboard' ? themeId : null}
      readyThemeIds={ready}
      onSelect={selectTheme}
      onUploaded={(board) => selectTheme(board.id)}
      source={source}
      onSource={selectSource}
      referenceUrl={open.referenceUrl}
      onReference={(file) => void uploadReference(open.id, file)}
      referenceUploading={uploadProgress !== null}
      horizontal={isMobile}
    />
  )

  // The look in the frame right now: what a walkthrough would start from.
  const shownLook = hasLook && active ? (active.outputs[Math.min(outputIndex, active.outputs.length - 1)] ?? null) : null
  const look = shownLook ? { id: shownLook.id, url: shownLook.url, width: shownLook.width, height: shownLook.height } : null
  const videoBlocked = walkthroughBlockedReason(videoCapabilities, !!look)
  const walkthroughButton = (
    <button
      type="button"
      onClick={() => setVideoOpen(true)}
      disabled={videoBlocked !== null}
      title={videoBlocked ?? 'Film a walkthrough of this look (V)'}
      aria-label="Video walkthrough"
      className="flex h-11 w-11 items-center justify-center rounded-lg text-slate-400 transition hover:bg-ink-800 hover:text-slate-100 disabled:opacity-40 md:h-8 md:w-8"
    >
      <Clapperboard size={isMobile ? 18 : 15} />
    </button>
  )

  const videoModal = (
    <VideoWalkthroughModal
      wedding={wedding}
      open={videoOpen}
      onClose={() => setVideoOpen(false)}
      canvasId={open.id}
      canvasName={open.name}
      look={look}
      themeLabel={hasSource(source, open.referenceUrl, themeId) ? theme : null}
    />
  )

  /** The film finished while the modal was closed: a quiet line with the way back in. */
  const readyNotice =
    announced && !videoOpen ? (
      <div className="anim-rise fixed inset-x-0 bottom-20 z-40 mx-auto flex w-[min(28rem,calc(100%-1.5rem))] items-center gap-2 rounded-xl border border-ink-700 bg-ink-900/95 px-3 py-2.5 text-[12.5px] text-slate-100 shadow-2xl backdrop-blur md:bottom-6">
        <Clapperboard size={15} className="shrink-0 text-amber-400" />
        <span className="flex-1">{announced.status === 'ready' ? 'Your walkthrough is ready.' : 'The walkthrough did not finish.'}</span>
        <button
          type="button"
          onClick={() => {
            openVideo(announced)
            setVideoOpen(true)
          }}
          className="rounded-lg bg-amber-400 px-2.5 py-1 text-[12px] font-semibold text-ink-950"
        >
          View
        </button>
        <button type="button" onClick={dismissNotice} aria-label="Dismiss" className="flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:text-slate-100">
          <X size={14} />
        </button>
      </div>
    ) : null

  const videoHistory = (
    <VideoHistory
      videos={videos}
      canvasName={open.name}
      wedding={wedding}
      onPlay={(video) => {
        openVideo(video)
        setVideoOpen(true)
      }}
      onDelete={(video) => void archiveVideo(video.id)}
      onRestore={(video) => void restoreVideo(video.id)}
    />
  )

  const downloadButton = (
    <button
      type="button"
      onClick={download}
      disabled={!canDownload}
      title={hasLook ? 'Download this look' : open.cleanedUrl ? 'Download the cleaned photo' : 'Nothing to download yet'}
      aria-label="Download"
      className="flex h-11 w-11 items-center justify-center rounded-lg text-slate-400 transition hover:bg-ink-800 hover:text-slate-100 disabled:opacity-40 md:h-8 md:w-8"
    >
      <Download size={isMobile ? 18 : 15} />
    </button>
  )

  const shareButton = (
    <ShareButton
      subject={{ kind: 'look', venue: open.name, wedding, theme: hasLook ? theme : null }}
      ready={!!shareOutputId}
      shareKey={shareOutputId ?? ''}
      createShare={createShare}
      fetchFile={fetchLookFile}
      iconSize={isMobile ? 18 : 15}
      className="flex h-11 w-11 items-center justify-center rounded-lg text-slate-400 transition hover:bg-ink-800 hover:text-slate-100 disabled:opacity-40 md:h-8 md:w-8"
    />
  )

  if (isMobile) {
    return (
      <div className="flex h-full flex-col bg-ink-950">
        <header className="flex h-14 shrink-0 items-center gap-1 border-b border-ink-700 bg-ink-900 px-1">
          <Link to="/visualise" aria-label="Back to canvases" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-slate-400 active:scale-90">
            <ArrowLeft size={20} />
          </Link>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-[15px] leading-5 font-medium text-slate-100">{open.name}</h1>
            <p className="truncate text-[11.5px] leading-4 text-slate-500">{hasSource(source, open.referenceUrl, themeId) ? theme : source === 'reference' ? 'Add a reference photo' : 'Pick a theme'}</p>
          </div>
          {walkthroughButton}
          {shareButton}
          {downloadButton}
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto pb-24">
          {/* The frame takes the photo's own shape, capped so the rail stays in reach; no letterbox to hold. */}
          <div className="p-3">
            <div className="mx-auto w-full" style={{ aspectRatio: `${open.venueWidth} / ${open.venueHeight}`, maxHeight: '56vh', maxWidth: `calc(56vh * ${open.venueWidth} / ${open.venueHeight})` }}>{frame}</div>
          </div>
          <div className="flex items-center gap-2 px-3">
            {active ? <div className="min-w-0 flex-1"><Variations run={active} index={outputIndex} onIndex={setOutputIndex} /></div> : <span className="flex-1" />}
            {cleanButton}
          </div>
          <div className="mt-3">{rail}</div>
          {details ? <div className="px-3 pt-3">{details}</div> : null}
          <div className="px-3 pt-3">{videoHistory}</div>
          {error ? <div className="px-3 pt-3">{error}</div> : null}
          {/* Last before the bar, so it sits just above Generate. */}
          <div className="px-3 pt-3">{notesBox}</div>
        </div>

        {/* Fixed along the bottom: the answers and the one action, under a thumb. */}
        <div className="fixed inset-x-0 bottom-0 z-30 flex items-center gap-2 border-t border-ink-700 bg-ink-900/95 px-3 py-2 backdrop-blur" style={{ paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom))' }}>
          <FunctionAreaControl eventFunction={open.eventFunction} areaKind={open.areaKind} onChange={(patch) => void updateCanvas(open.id, patch)} disabled={inFlight} up />
          {generateButton}
        </div>
        {readyNotice}
        {videoModal}
      </div>
    )
  }

  return (
    <div className="flex h-full flex-col bg-ink-950">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-ink-700 bg-ink-900 px-3">
        <Link to="/visualise" title="Back to canvases" className="group flex h-8 w-8 items-center justify-center rounded-md text-slate-500 transition-all duration-200 hover:bg-ink-800 hover:text-slate-200 active:scale-90">
          <ArrowLeft size={16} className="transition-transform duration-200 group-hover:-translate-x-0.5" />
        </Link>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-[13px] font-semibold text-slate-100">{open.name}</h1>
          <p className="truncate text-[11px] text-slate-500">
            {hasSource(source, open.referenceUrl, themeId) ? theme : source === 'reference' ? 'No reference photo yet' : 'No theme yet'} · {open.runCount} run{open.runCount === 1 ? '' : 's'}
          </p>
        </div>
        <FunctionAreaControl eventFunction={open.eventFunction} areaKind={open.areaKind} onChange={(patch) => void updateCanvas(open.id, patch)} disabled={inFlight} />
        {cleanButton}
        {walkthroughButton}
        {shareButton}
        {downloadButton}
      </header>

      <div className="flex min-h-0 flex-1">
        <main className="flex min-w-0 flex-1 flex-col gap-3 p-4">
          <div className="min-h-0 flex-1">{frame}</div>
          {active ? <Variations run={active} index={outputIndex} onIndex={setOutputIndex} /> : null}
          {details}
          {videoHistory}
          {error}
        </main>

        <aside className="flex w-[300px] shrink-0 flex-col border-l border-ink-700 bg-ink-900">
          <div className="min-h-0 flex-1 overflow-y-auto pt-2">{rail}</div>
          <footer className="flex flex-col gap-2 border-t border-ink-700 p-3">
            {notesBox}
            {generateButton}
            <p className="text-center text-[10.5px] text-slate-600">← → looks · drag the line to compare · Enter generate</p>
          </footer>
        </aside>
      </div>
      {readyNotice}
      {videoModal}
    </div>
  )
}

/**
 * A few words to the stylist, above Generate. Optional, and said so: the
 * theme already carries the look, this is for what the theme cannot know —
 * "keep the chandeliers", "no stage", "all white florals". It outranks the
 * theme, and typing anything new means a new brief rather than a re-render.
 * Cmd/Ctrl+Enter generates from inside the box; plain Enter is a new line.
 */
function StylistNotes({ value, onChange, onSubmit, disabled }: {
  readonly value: string
  readonly onChange: (value: string) => void
  readonly onSubmit: () => void
  readonly disabled: boolean
}): React.JSX.Element {
  const nearLimit = value.length > VISUALISE_NOTES_MAX - 100
  return (
    <label className="flex flex-col gap-1">
      <span className="flex items-baseline justify-between text-[10.5px] tracking-wider text-slate-500 uppercase">
        <span>Tell the stylist <span className="normal-case tracking-normal text-slate-600">· optional</span></span>
        {nearLimit ? <span className="normal-case tracking-normal">{value.length}/{VISUALISE_NOTES_MAX}</span> : null}
      </span>
      <textarea
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault()
            onSubmit()
          }
        }}
        disabled={disabled}
        maxLength={VISUALISE_NOTES_MAX}
        rows={2}
        placeholder="e.g. keep the chandeliers · no stage · all white florals · guests at round tables"
        className="w-full resize-none rounded-lg border border-ink-700 bg-ink-950 px-3 py-2 text-[12.5px] leading-snug text-slate-100 outline-none transition placeholder:text-slate-600 focus:border-amber-400 focus:ring-2 focus:ring-amber-400/20 disabled:opacity-50"
      />
    </label>
  )
}

/**
 * The brief, folded under the photo. Opens to what the stylist read and
 * meant, with the concept editable and a way to have it rewritten.
 */
function Details({ run, estimate, busy, onRebrief }: {
  readonly run: VisualisationDetail
  readonly estimate: ReturnType<typeof useVisualiseStore.getState>['estimate']
  readonly busy: boolean
  readonly onRebrief: (edited: { notes?: string; concept?: string }) => void
}): React.JSX.Element | null {
  const [open, setOpen] = useState(false)
  const [notes, setNotes] = useState(run.notes ?? '')
  const [concept, setConcept] = useState(run.brief?.concept ?? '')
  useEffect(() => {
    setNotes(run.notes ?? '')
    setConcept(run.brief?.concept ?? '')
  }, [run.id, run.notes, run.brief?.concept])
  if (!run.brief) return null
  const edited = concept.trim() !== run.brief.concept.trim() || notes.trim() !== (run.notes ?? '').trim()
  return (
    <section className="shrink-0 rounded-xl border border-ink-700 bg-ink-900">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex min-h-[40px] w-full items-center gap-2 px-3.5 text-left text-[12.5px] text-slate-300 hover:bg-ink-800/50">
        <ChevronDown size={14} className={`text-slate-500 transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
        <span className="font-medium text-slate-100">Details</span>
        <span className="truncate text-slate-500">— what the AI read, and the brief it wrote</span>
      </button>
      {open ? (
        <div className="anim-fade flex flex-col gap-3 border-t border-ink-700 p-3.5">
          <BriefPanel brief={run.brief} notes={notes} concept={concept} onNotes={setNotes} onConcept={setConcept} editable />
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy || !edited}
              onClick={() => onRebrief({ ...(notes.trim() ? { notes: notes.trim() } : {}), ...(concept.trim() !== run.brief?.concept.trim() ? { concept: concept.trim() } : {}) })}
              className="flex min-h-[36px] items-center gap-1.5 rounded-lg border border-ink-700 px-3 text-[12px] text-slate-200 transition hover:border-amber-400/60 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {busy ? <LoaderCircle size={13} className="animate-spin" /> : <RefreshCw size={13} />} Rewrite brief
              <span className="text-slate-500">{formatActionCost(estimate, 'rebrief')}</span>
            </button>
            <span className="text-[11px] text-slate-500">{edited ? 'Your edits outrank the theme.' : 'Edit the concept or add a note to rewrite.'}</span>
          </div>
        </div>
      ) : null}
    </section>
  )
}
