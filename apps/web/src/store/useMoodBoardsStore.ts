import { create } from 'zustand'
import type { MoodBoardDetail, MoodBoardSummary } from '@venue/shared'
import { api, apiErrorMessage } from '../api/client'
import { fileToBase64 } from '../utils/base64'
import { extractMoodBoard } from '../utils/moodBoard'

export interface MoodBoardsStore {
  readonly items: MoodBoardSummary[]
  readonly status: 'idle' | 'loading' | 'ready' | 'error'
  readonly error: string | null
  /** Set while a PDF is being parsed and uploaded. */
  readonly uploading: boolean

  load: () => Promise<void>
  /** Parses a PDF in the browser, then stores the derived palette and rasters. */
  upload: (file: File, name?: string) => Promise<MoodBoardDetail | null>
  rename: (id: string, name: string) => Promise<void>
  remove: (id: string) => Promise<void>
  clearError: () => void
}

/** "autumn-ceremony (1).pdf" -> "autumn-ceremony (1)" */
function nameFromFile(fileName: string): string {
  return fileName.replace(/\.pdf$/i, '').trim() || 'Mood board'
}

export const useMoodBoardsStore = create<MoodBoardsStore>()((set) => ({
  items: [],
  status: 'idle',
  error: null,
  uploading: false,

  load: async () => {
    set({ status: 'loading', error: null })
    try {
      set({ items: await api.listMoodBoards(), status: 'ready' })
    } catch (cause) {
      set({ status: 'error', error: apiErrorMessage(cause) })
    }
  },

  upload: async (file, name) => {
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      set({ error: 'That file is not a PDF.' })
      return null
    }
    set({ uploading: true, error: null })
    try {
      // Parsed client-side: the palette extraction already runs in the browser
      // for the live preview, and sending the PDF to the server just to do the
      // same work again would double the cost and need a PDF stack there.
      const parsed = await extractMoodBoard(file)
      const created = await api.createMoodBoard({
        name: name?.trim() || nameFromFile(file.name),
        fileName: file.name,
        swatches: parsed.swatches,
        preview: parsed.preview,
        thumbnail: parsed.thumbnail,
        pageCount: parsed.pageCount,
        // Archived so the viewer can show every page; the palette only ever
        // comes from page 1, and boards are routinely dozens of pages long.
        file: await fileToBase64(file),
      })
      // The texture was only needed to produce the rasters; the studio rebuilds
      // its own from the stored preview when a board is applied.
      parsed.texture.dispose()

      const { preview: _preview, ...summary } = created
      set((state) => ({ items: [summary, ...state.items], uploading: false }))
      return created
    } catch (cause) {
      set({ uploading: false, error: apiErrorMessage(cause) })
      return null
    }
  },

  rename: async (id, name) => {
    try {
      const updated = await api.renameMoodBoard(id, name)
      set((state) => ({
        items: state.items.map((item) => (item.id === id ? updated : item)),
      }))
    } catch (cause) {
      set({ error: apiErrorMessage(cause) })
    }
  },

  remove: async (id) => {
    const previous = useMoodBoardsStore.getState().items
    set({ items: previous.filter((item) => item.id !== id) })
    try {
      await api.deleteMoodBoard(id)
    } catch (cause) {
      set({ items: previous, error: apiErrorMessage(cause) })
    }
  },

  clearError: () => set({ error: null }),
}))
