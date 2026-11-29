/**
 * Single place the pdf.js worker is configured.
 *
 * Two features now read PDFs — vector wall extraction and mood-board
 * rasterising — and `GlobalWorkerOptions` is process-wide. Importing this
 * module for the side effect keeps that setup owned in one file instead of
 * having each consumer set it and hope the paths agree.
 */
import { GlobalWorkerOptions } from 'pdfjs-dist'
import workerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

GlobalWorkerOptions.workerSrc = workerSrc
