import { create } from 'zustand'
import type { AuthUser, LoginRequest, SignupRequest, TourId } from '@venue/shared'
import { ApiRequestError, api } from '../api/client'

/**
 * `unknown` is the state before the cookie has been checked. It matters: without
 * it the app would flash the login page on every reload for a signed-in user.
 */
export type AuthStatus = 'unknown' | 'authenticated' | 'anonymous'

export interface AuthStore {
  readonly status: AuthStatus
  readonly user: AuthUser | null
  readonly error: string | null
  readonly busy: boolean

  /** Restores the session from the httpOnly cookie. Called once on boot. */
  restore: () => Promise<void>
  login: (body: LoginRequest) => Promise<boolean>
  signup: (body: SignupRequest) => Promise<boolean>
  logout: () => Promise<void>
  /** Remembers a tour as seen. Applied locally at once; the server is told after. */
  completeTour: (tourId: TourId) => Promise<void>
  clearError: () => void
}

function messageFor(cause: unknown): string {
  if (cause instanceof ApiRequestError) return cause.message
  return 'Could not reach the server. Is the API running?'
}

export const useAuthStore = create<AuthStore>()((set) => ({
  status: 'unknown',
  user: null,
  error: null,
  busy: false,

  restore: async () => {
    try {
      const { user } = await api.me()
      set({ status: 'authenticated', user })
    } catch {
      // A 401 here is the normal signed-out case, not an error worth showing.
      set({ status: 'anonymous', user: null })
    }
  },

  login: async (body) => {
    set({ busy: true, error: null })
    try {
      const { user } = await api.login(body)
      set({ status: 'authenticated', user, busy: false })
      return true
    } catch (cause) {
      set({ busy: false, error: messageFor(cause) })
      return false
    }
  },

  signup: async (body) => {
    set({ busy: true, error: null })
    try {
      const { user } = await api.signup(body)
      set({ status: 'authenticated', user, busy: false })
      return true
    } catch (cause) {
      set({ busy: false, error: messageFor(cause) })
      return false
    }
  },

  logout: async () => {
    try {
      await api.logout()
    } finally {
      // Sign out locally even if the request failed; the cookie may already be
      // gone, and leaving the UI signed in would be worse than a stale cookie.
      set({ status: 'anonymous', user: null })
    }
  },

  completeTour: async (tourId) => {
    // Optimistic: the tour must not reappear on the next page even if the
    // request is slow, and a failure here is not worth a message.
    set((state) =>
      state.user && !state.user.toursCompleted.includes(tourId)
        ? { user: { ...state.user, toursCompleted: [...state.user.toursCompleted, tourId] } }
        : {},
    )
    try {
      const { user } = await api.completeTour(tourId)
      set((state) => (state.user?.id === user.id ? { user } : {}))
    } catch {
      // Kept locally for this session; the server catches up on a later tour.
    }
  },

  clearError: () => set({ error: null }),
}))
