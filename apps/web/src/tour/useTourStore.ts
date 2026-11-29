import { create } from 'zustand'
import type { TourId } from '@venue/shared'
import { TOURS } from './steps'

/**
 * Which tour is running and where it is. One at a time, page-agnostic: the
 * overlay reads this, the pages start it, and marking a tour as seen on the
 * account is the caller's business — the store only knows about the run.
 */
export interface TourStore {
  readonly active: TourId | null
  readonly step: number
  /** Why the last run ended, for whoever records it. Cleared by `start`. */
  readonly ended: { readonly id: TourId; readonly how: 'finished' | 'skipped' } | null

  start: (id: TourId) => void
  next: () => void
  back: () => void
  /** Ends the run early; counts as seen, like finishing. */
  skip: () => void
  /** Called after `ended` has been acted on. */
  acknowledge: () => void
}

export const useTourStore = create<TourStore>()((set, get) => ({
  active: null,
  step: 0,
  ended: null,

  start: (id) => set({ active: id, step: 0, ended: null }),

  next: () => {
    const { active, step } = get()
    if (!active) return
    if (step + 1 >= TOURS[active].steps.length) {
      set({ active: null, step: 0, ended: { id: active, how: 'finished' } })
      return
    }
    set({ step: step + 1 })
  },

  back: () => set((state) => (state.active && state.step > 0 ? { step: state.step - 1 } : {})),

  skip: () => {
    const { active } = get()
    if (!active) return
    set({ active: null, step: 0, ended: { id: active, how: 'skipped' } })
  },

  acknowledge: () => set({ ended: null }),
}))
