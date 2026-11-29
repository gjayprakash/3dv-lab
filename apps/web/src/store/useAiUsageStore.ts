import { create } from 'zustand'

/**
 * A tick that says "the models were just asked something".
 *
 * The studio's running total is read from the API rather than kept here, so
 * it agrees with the dashboard to the cent; what the store holds is only the
 * signal to read it again. Every AI call site bumps it, success or failure,
 * because a failed call is on the bill too.
 */
export interface AiUsageStore {
  readonly version: number
  bump: () => void
}

export const useAiUsageStore = create<AiUsageStore>()((set) => ({
  version: 0,
  bump: () => set((state) => ({ version: state.version + 1 })),
}))
