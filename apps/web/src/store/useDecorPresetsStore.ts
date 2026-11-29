import { create } from 'zustand'
import type { DecorPreset, GeneratePresetRequest } from '@venue/shared'
import { api, apiErrorMessage } from '../api/client'
import { useAiUsageStore } from './useAiUsageStore'

/**
 * The stylist's saved dressings for the mood board in the studio.
 *
 * Generating one is the only model call; applying one is the same pure
 * expansion a built-in preset goes through, so a couple pays for a dressing
 * once and reuses it on every floor plan they try.
 */
export interface DecorPresetsStore {
  /** Presets of `boardId`, newest first. */
  readonly items: DecorPreset[]
  readonly boardId: string | null
  readonly status: 'idle' | 'loading' | 'ready' | 'error'
  readonly error: string | null
  /** Set while the stylist is designing one. */
  readonly generating: boolean

  load: (moodBoardId: string) => Promise<void>
  generate: (body: GeneratePresetRequest) => Promise<DecorPreset | null>
  remove: (id: string) => Promise<void>
  clearError: () => void
}

export const useDecorPresetsStore = create<DecorPresetsStore>()((set) => ({
  items: [],
  boardId: null,
  status: 'idle',
  error: null,
  generating: false,

  load: async (moodBoardId) => {
    set({ boardId: moodBoardId, status: 'loading', error: null })
    try {
      const items = await api.listPresets(moodBoardId)
      // A board switched mid-flight keeps the list it asked for.
      set((state) => (state.boardId === moodBoardId ? { items, status: 'ready' } : {}))
    } catch (cause) {
      set({ status: 'error', error: apiErrorMessage(cause) })
    }
  },

  generate: async (body) => {
    set({ generating: true, error: null })
    try {
      const created = await api.generatePreset(body)
      set((state) => ({
        items: state.boardId === body.moodBoardId ? [created, ...state.items] : state.items,
        generating: false,
      }))
      return created
    } catch (cause) {
      set({ generating: false, error: apiErrorMessage(cause) })
      return null
    } finally {
      // Designing a preset is a model call, paid for whether or not it came back.
      useAiUsageStore.getState().bump()
    }
  },

  remove: async (id) => {
    const previous = useDecorPresetsStore.getState().items
    set({ items: previous.filter((item) => item.id !== id) })
    try {
      await api.deletePreset(id)
    } catch (cause) {
      set({ items: previous, error: apiErrorMessage(cause) })
    }
  },

  clearError: () => set({ error: null }),
}))
