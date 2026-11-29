import { create } from 'zustand'
import type { FloorPlanDetail, FloorPlanSummary } from '@venue/shared'
import { api, apiErrorMessage } from '../api/client'
import type { ParseResult, WallPath } from '../types'
import { fileToBase64 } from '../utils/base64'
import { parseFloorPlanPdf } from '../utils/pdfParser'
import { planThumbnail } from '../utils/planThumbnail'

/** Metres for the longest side of a freshly parsed plan; the studio can rescale. */
export const DEFAULT_FIT_SIZE = 20

/**
 * A PDF read but not yet saved.
 *
 * Parsing and saving are two steps so the reading can be looked at — and,
 * optionally, cleaned by the model — before it goes into the library. The
 * parse is detailed: it carries every candidate path and the page image, which
 * is what cleaning needs, and costs one page render more than a plain parse.
 */
export interface StagedPlan {
  readonly file: File
  readonly name: string
  readonly parsed: ParseResult
}

/** What to save from a staged plan: the parser's walls, or a cleaned reading with the parser's kept beside it. */
export interface SaveChoice {
  readonly wallPaths: readonly WallPath[]
  readonly cleanedWithAi: boolean
}

export interface FloorPlansStore {
  readonly items: FloorPlanSummary[]
  readonly status: 'idle' | 'loading' | 'ready' | 'error'
  readonly error: string | null
  /** Set while a PDF is being parsed or a plan saved. */
  readonly uploading: boolean

  load: () => Promise<void>
  /** Reads a PDF in the browser. Nothing is sent anywhere. */
  parse: (file: File) => Promise<StagedPlan | null>
  /** Stores a staged plan's walls and drawing in the library. */
  save: (staged: StagedPlan, choice?: SaveChoice) => Promise<FloorPlanDetail | null>
  rename: (id: string, name: string) => Promise<void>
  remove: (id: string) => Promise<void>
  /** Restores the parser's own walls on a plan the model cleaned. */
  revertCleanup: (id: string) => Promise<void>
  clearError: () => void
}

/** "riverside-barn (1).pdf" -> "riverside-barn (1)" */
function nameFromFile(fileName: string): string {
  return fileName.replace(/\.pdf$/i, '').trim() || 'Floor plan'
}

export const useFloorPlansStore = create<FloorPlansStore>()((set) => ({
  items: [],
  status: 'idle',
  error: null,
  uploading: false,

  load: async () => {
    set({ status: 'loading', error: null })
    try {
      set({ items: await api.listFloorPlans(), status: 'ready' })
    } catch (cause) {
      set({ status: 'error', error: apiErrorMessage(cause) })
    }
  },

  parse: async (file) => {
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      set({ error: 'That file is not a PDF.' })
      return null
    }
    set({ uploading: true, error: null })
    try {
      // Parsed client-side, like a mood board's palette: pdf.js is already
      // bundled here, and extracting walls on the server would mean a second
      // PDF stack producing results this browser must trust anyway.
      const parsed = await parseFloorPlanPdf(file, { fitSize: DEFAULT_FIT_SIZE, detailed: true })
      if (parsed.paths.length === 0) {
        set({
          uploading: false,
          error: 'No vector paths found. Scanned or image-only PDFs cannot be extruded.',
        })
        return null
      }
      set({ uploading: false })
      return { file, name: nameFromFile(file.name), parsed }
    } catch (cause) {
      set({ uploading: false, error: cause instanceof Error ? cause.message : 'Could not read that PDF.' })
      return null
    }
  },

  save: async ({ file, name, parsed }, choice) => {
    set({ uploading: true, error: null })
    try {
      // The plan's longest side in metres. A drawing with dimension labels is
      // read at its true size; one without is fitted to the default, and the
      // studio's "Longest side" field rescales from whichever it was.
      const longest = Math.max(parsed.size.width, parsed.size.depth)
      const fitSize = longest > 0 ? Math.round(longest * 10) / 10 : DEFAULT_FIT_SIZE
      const wallPaths = choice?.wallPaths ?? parsed.paths
      const cleaned = choice?.cleanedWithAi === true

      const created = await api.createFloorPlan({
        name,
        fileName: file.name,
        wallPaths,
        thumbnail: planThumbnail(wallPaths),
        fitSize,
        pageCount: parsed.pageCount,
        // Archived so the original drawing can still be read; the parsed walls
        // are a lossy reading of it, not a replacement.
        file: await fileToBase64(file),
        // A cleaned reading keeps the parser's own beside it, for Revert.
        ...(cleaned ? { sourceWallPaths: parsed.paths, cleanedWithAi: true } : {}),
      })

      const { wallPaths: _wallPaths, sourceWallPaths: _source, ...summary } = created
      set((state) => ({ items: [summary, ...state.items], uploading: false }))
      return created
    } catch (cause) {
      set({ uploading: false, error: apiErrorMessage(cause) })
      return null
    }
  },

  rename: async (id, name) => {
    try {
      const updated = await api.renameFloorPlan(id, name)
      set((state) => ({
        items: state.items.map((item) => (item.id === id ? updated : item)),
      }))
    } catch (cause) {
      set({ error: apiErrorMessage(cause) })
    }
  },

  remove: async (id) => {
    const previous = useFloorPlansStore.getState().items
    set({ items: previous.filter((item) => item.id !== id) })
    try {
      await api.deleteFloorPlan(id)
    } catch (cause) {
      set({ items: previous, error: apiErrorMessage(cause) })
    }
  },

  revertCleanup: async (id) => {
    try {
      // The thumbnail is drawn from the walls and the server has no canvas, so
      // it is redrawn here from the parser's walls and sent with the request.
      const detail = await api.getFloorPlan(id)
      if (!detail.sourceWallPaths) return
      const restored = await api.revertFloorPlanCleanup(id, { thumbnail: planThumbnail(detail.sourceWallPaths) })
      const { wallPaths: _wallPaths, sourceWallPaths: _source, ...summary } = restored
      set((state) => ({ items: state.items.map((item) => (item.id === id ? summary : item)) }))
    } catch (cause) {
      set({ error: apiErrorMessage(cause) })
    }
  },

  clearError: () => set({ error: null }),
}))
