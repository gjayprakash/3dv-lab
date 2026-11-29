import { create } from 'zustand'
import type { CreateVideoRequest, VideoCapabilities, VideoEstimate, VideoSettings, VisualiseVideoSummary } from '@venue/shared'
import { api, apiErrorMessage } from '../api/client'
import { isRunning } from '../utils/visualiseVideo'

const POLL_MS = 3000
const POLL_MAX_MS = 8000
const POLL_BACKOFF = 1.25

/**
 * Walkthrough films, as the canvas reads them.
 *
 * One film at a time is all the API allows, so there is one thing being
 * watched and one list behind it. The watch outlives the modal on purpose:
 * closing it does not stop the film, and the page shows a notice when the
 * film is ready whether or not anyone is still looking at the modal.
 */
interface VideoStore {
  readonly capabilities: VideoCapabilities | null
  readonly estimate: VideoEstimate | null
  readonly videos: VisualiseVideoSummary[]
  readonly listStatus: 'idle' | 'loading' | 'ready'
  /** The film being watched, whether or not the modal is open. */
  readonly active: VisualiseVideoSummary | null
  /** Set once a watched film finishes, until the notice is dismissed. */
  readonly announced: VisualiseVideoSummary | null
  readonly busy: boolean
  readonly error: string | null
  /** What the modal was set to last time, so the next one opens the same way. */
  readonly remembered: Partial<VideoSettings>

  loadCapabilities: () => Promise<void>
  loadEstimate: (settings: VideoSettings) => Promise<void>
  loadVideos: (canvasId: string) => Promise<void>
  create: (canvasId: string, body: CreateVideoRequest) => Promise<VisualiseVideoSummary | null>
  watch: (id: string | null) => void
  open: (video: VisualiseVideoSummary) => void
  dismissNotice: () => void
  archive: (id: string) => Promise<void>
  restore: (id: string) => Promise<void>
  remember: (settings: VideoSettings) => void
  stop: () => void
  clearError: () => void
}

/** Module-level, not state: a timer is not something a component should re-render over. */
let timer: ReturnType<typeof setTimeout> | null = null
let watching: string | null = null
let delay = POLL_MS

function clearTimer(): void {
  if (timer !== null) clearTimeout(timer)
  timer = null
}

export const useVisualiseVideoStore = create<VideoStore>()((set, get) => {
  const replace = (video: VisualiseVideoSummary): VisualiseVideoSummary[] => {
    const known = get().videos.some((entry) => entry.id === video.id)
    return known ? get().videos.map((entry) => (entry.id === video.id ? video : entry)) : [video, ...get().videos]
  }

  const poll = async (id: string): Promise<void> => {
    try {
      const video = await api.getVideo(id)
      if (watching !== id) return
      set({ videos: replace(video), active: video, error: null })
      if (!isRunning(video)) {
        // Finished while the modal may be closed: the page says so.
        watching = null
        clearTimer()
        set({ announced: video })
        return
      }
    } catch (cause) {
      if (watching !== id) return
      set({ error: apiErrorMessage(cause) })
    }
    delay = Math.min(POLL_MAX_MS, Math.round(delay * POLL_BACKOFF))
    timer = setTimeout(() => void poll(id), delay)
  }

  return {
    capabilities: null,
    estimate: null,
    videos: [],
    listStatus: 'idle',
    active: null,
    announced: null,
    busy: false,
    error: null,
    remembered: {},

    loadCapabilities: async () => {
      try {
        set({ capabilities: await api.videoCapabilities() })
      } catch {
        // The button then says it is still checking; it never blocks the canvas.
      }
    },

    loadEstimate: async (settings) => {
      try {
        set({ estimate: await api.videoEstimate(settings.durationSeconds, settings.resolution, settings.audio) })
      } catch {
        set({ estimate: null })
      }
    },

    loadVideos: async (canvasId) => {
      set({ listStatus: 'loading' })
      try {
        const videos = await api.canvasVideos(canvasId)
        set({ videos, listStatus: 'ready' })
        // A film left running by a previous visit is picked up where it was.
        const running = videos.find(isRunning)
        if (running && watching === null) get().watch(running.id)
      } catch (cause) {
        set({ listStatus: 'ready', error: apiErrorMessage(cause) })
      }
    },

    create: async (canvasId, body) => {
      set({ busy: true, error: null })
      try {
        const video = await api.createVideo(canvasId, body)
        set({ busy: false, videos: replace(video), active: video, announced: null })
        get().watch(video.id)
        return video
      } catch (cause) {
        set({ busy: false, error: apiErrorMessage(cause) })
        return null
      }
    },

    watch: (id) => {
      if (id === null) {
        watching = null
        clearTimer()
        return
      }
      if (watching === id) return
      watching = id
      delay = POLL_MS
      clearTimer()
      timer = setTimeout(() => void poll(id), delay)
    },

    open: (video) => set({ active: video, announced: null }),
    dismissNotice: () => set({ announced: null }),

    archive: async (id) => {
      const before = get().videos
      // Optimistic: the row goes at once and comes back if the server refuses.
      set({ videos: before.filter((entry) => entry.id !== id) })
      try {
        await api.archiveVideo(id)
      } catch (cause) {
        set({ videos: before, error: apiErrorMessage(cause) })
      }
    },

    restore: async (id) => {
      try {
        const video = await api.restoreVideo(id)
        set({ videos: replace(video) })
      } catch (cause) {
        set({ error: apiErrorMessage(cause) })
      }
    },

    remember: (settings) => set({ remembered: settings }),

    stop: () => {
      watching = null
      clearTimer()
    },

    clearError: () => set({ error: null }),
  }
})
