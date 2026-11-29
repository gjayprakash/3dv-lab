import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import '../../utils/pdfWorker'
import { getDocument } from 'pdfjs-dist'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { Download, FileText, LoaderCircle, TriangleAlert, X } from 'lucide-react'

/** Longest edge of a rendered page, in pixels. */
const PAGE_RENDER_SIZE = 1400
/** Start rendering a page this far before it scrolls into view. */
const PRERENDER_MARGIN = '800px'

interface PageSize {
  readonly width: number
  readonly height: number
}

export interface PdfViewerDoc {
  readonly title: string
  /** One line under the title; the caller knows which facts are worth showing. */
  readonly subtitle: string
  /** Credentialed route serving the PDF, or null when none was archived. */
  readonly fileUrl: string | null
  readonly fileName: string
  /** Shown in place of the pages when `fileUrl` is null. */
  readonly fallback?: ReactNode
}

/**
 * Full-document reader for an archived PDF, shared by both libraries.
 *
 * Pages are drawn with pdf.js rather than handed to an `<iframe src=".pdf">`.
 * That depends on a built-in PDF plugin, which is absent or disabled in plenty
 * of contexts — it renders blank inside an embedded webview — and pdf.js is
 * already bundled for parsing, so drawing the pages costs nothing and behaves
 * the same everywhere.
 *
 * The bytes are fetched here and passed to pdf.js as `data`, instead of giving
 * it the URL: these routes are cookie-authenticated, and this keeps the request
 * on the app's own credentialed fetch rather than pdf.js's worker transport.
 */
export function PdfViewer({
  doc,
  onClose,
}: {
  readonly doc: PdfViewerDoc | null
  readonly onClose: () => void
}): React.JSX.Element | null {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null)
  const [pageSizes, setPageSizes] = useState<PageSize[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const fileUrl = doc?.fileUrl ?? null

  useEffect(() => {
    if (!fileUrl) return
    let cancelled = false
    setLoading(true)
    setError(null)
    setPdf(null)
    setPageSizes([])

    const load = async (): Promise<void> => {
      // The file is in the public bucket: a plain cross-origin fetch, no cookie.
      const response = await fetch(fileUrl)
      if (!response.ok) throw new Error(`Could not load the PDF (${response.status}).`)
      const data = new Uint8Array(await response.arrayBuffer())

      const task = getDocument({ data })
      const document_ = await task.promise
      if (cancelled) return

      // Page viewports are metadata, so measuring every page up front is cheap
      // and lets the scroller reserve correct space before anything is drawn.
      const sizes: PageSize[] = []
      for (let number = 1; number <= document_.numPages; number++) {
        const page = await document_.getPage(number)
        const viewport = page.getViewport({ scale: 1 })
        sizes.push({ width: viewport.width, height: viewport.height })
        page.cleanup()
      }
      if (cancelled) return

      setPdf(document_)
      setPageSizes(sizes)
      setLoading(false)
    }

    void load().catch((cause: unknown) => {
      if (cancelled) return
      setError(cause instanceof Error ? cause.message : 'Could not open that PDF.')
      setLoading(false)
    })

    return () => {
      cancelled = true
    }
  }, [fileUrl])

  useEffect(() => {
    if (!doc) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [doc, onClose])

  if (!doc) return null

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={doc.title}
      className="fixed inset-0 z-50 flex items-center justify-center p-6"
    >
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="anim-fade absolute inset-0 cursor-default bg-black/80 backdrop-blur-sm"
      />

      <div className="anim-pop relative flex h-[88vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-ink-700 bg-ink-900 shadow-2xl">
        <header className="flex items-center gap-3 border-b border-ink-700 px-5 py-3">
          <FileText size={16} className="shrink-0 text-amber-400" />
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-[14px] font-semibold text-slate-100">{doc.title}</h2>
            <p className="truncate text-[11.5px] text-slate-500">{doc.subtitle}</p>
          </div>

          {fileUrl ? (
            <a
              href={fileUrl}
              download={doc.fileName}
              className="flex items-center gap-1.5 rounded-lg border border-ink-700 px-3 py-1.5 text-[12px] text-slate-300 transition hover:border-amber-400/50"
            >
              <Download size={13} /> Download
            </a>
          ) : null}

          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-md p-1.5 text-slate-500 transition-all duration-150 hover:rotate-90 hover:bg-ink-800 hover:text-slate-200"
          >
            <X size={16} />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto bg-ink-950 p-4">
          {!fileUrl ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
              {doc.fallback ?? (
                <p className="flex items-center gap-2 text-[13px] text-slate-400">
                  <TriangleAlert size={16} className="text-amber-400" /> No PDF was archived for
                  this item.
                </p>
              )}
            </div>
          ) : error ? (
            <p className="flex items-center justify-center gap-2 py-16 text-[13px] text-red-200">
              <TriangleAlert size={16} /> {error}
            </p>
          ) : loading ? (
            <p className="flex items-center justify-center gap-2 py-16 text-[13px] text-slate-500">
              <LoaderCircle size={18} className="animate-spin" /> Loading pages…
            </p>
          ) : (
            <div className="mx-auto flex max-w-3xl flex-col gap-4">
              {pageSizes.map((size, index) => (
                <PdfPage
                  key={index}
                  pdf={pdf}
                  pageNumber={index + 1}
                  size={size}
                  total={pageSizes.length}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}

/**
 * One page, drawn only once it is near the viewport.
 *
 * A mood board can run to forty-plus pages; rendering them all on open would
 * stall the modal for seconds and hold every page bitmap in memory at once.
 * The placeholder carries the page's real aspect ratio so the scrollbar is
 * correct before anything has been drawn.
 */
function PdfPage({
  pdf,
  pageNumber,
  size,
  total,
}: {
  readonly pdf: PDFDocumentProxy | null
  readonly pageNumber: number
  readonly size: PageSize
  readonly total: number
}): React.JSX.Element {
  const holderRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [visible, setVisible] = useState(false)
  const [drawn, setDrawn] = useState(false)

  useEffect(() => {
    const holder = holderRef.current
    if (!holder || visible) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setVisible(true)
      },
      { root: holder.closest('.overflow-y-auto'), rootMargin: PRERENDER_MARGIN },
    )
    observer.observe(holder)
    return () => observer.disconnect()
  }, [visible])

  useEffect(() => {
    if (!visible || drawn || !pdf) return
    let cancelled = false

    void (async () => {
      const page = await pdf.getPage(pageNumber)
      const canvas = canvasRef.current
      if (cancelled || !canvas) return

      const base = page.getViewport({ scale: 1 })
      const viewport = page.getViewport({
        scale: PAGE_RENDER_SIZE / Math.max(base.width, base.height),
      })
      canvas.width = Math.max(1, Math.floor(viewport.width))
      canvas.height = Math.max(1, Math.floor(viewport.height))

      const context = canvas.getContext('2d')
      if (!context) return
      // PDFs paint no background of their own.
      context.fillStyle = '#ffffff'
      context.fillRect(0, 0, canvas.width, canvas.height)
      await page.render({ canvas, canvasContext: context, viewport }).promise
      page.cleanup()
      if (!cancelled) setDrawn(true)
    })()

    return () => {
      cancelled = true
    }
  }, [visible, drawn, pdf, pageNumber])

  return (
    <div ref={holderRef} className="relative">
      <canvas
        ref={canvasRef}
        style={{ aspectRatio: `${size.width} / ${size.height}` }}
        className="w-full rounded-lg bg-white shadow-lg"
      />
      {!drawn ? (
        <span className="absolute inset-0 flex items-center justify-center text-[12px] text-slate-400">
          <LoaderCircle size={16} className="animate-spin" />
        </span>
      ) : null}
      <span className="mt-1 block text-center text-[10.5px] text-slate-600">
        Page {pageNumber} of {total}
      </span>
    </div>
  )
}

/**
 * "812 KB" / "1.2 MB", or an empty string when the size is unknown.
 *
 * Vector floor plans are routinely a few kilobytes, which "0.0 MB" reports as
 * nothing at all.
 */
export function formatFileSize(bytes: number | null): string {
  if (!bytes || bytes <= 0) return ''
  if (bytes < 1_048_576) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / 1_048_576).toFixed(1)} MB`
}
