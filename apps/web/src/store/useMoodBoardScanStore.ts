import { create } from 'zustand'
import type { MoodBoardObjectSummary, MoodBoardScanDetail } from '@venue/shared'
import { SCAN_IN_PROGRESS } from '@venue/shared'
import { api, apiErrorMessage } from '../api/client'

/** How often a running scan is asked about, and how far that slows down while it runs. */
const POLL_MS = 2000
const POLL_MAX_MS = 8000
const POLL_BACKOFF = 1.25

/**
 * One board's scan, and the objects it found.
 *
 * The scan runs on the server for tens of seconds, so this polls rather than
 * waits, and it backs off as it goes: the first few seconds are when a user is
 * watching, and a pass that is still going after a minute is not one they are
 * staring at. Polling stops itself on `ready` or `failed`, and on unmount, so
 * a forgotten tab is not a request every two seconds forever.
 */
export interface MoodBoardScanStore {
  readonly boardId: string | null
  readonly scan: MoodBoardScanDetail | null
  readonly status: 'idle' | 'loading' | 'ready' | 'error'
  readonly error: string | null
  /** Set while a pass is being queued, so the button can say so. */
  readonly starting: boolean

  /** Loads the latest pass and, if it is running, starts polling. */
  load: (boardId: string) => Promise<void>
  start: (boardId: string) => Promise<void>
  removeObject: (boardId: string, objectId: string) => Promise<void>
  /** Called when the page unmounts; a poll outliving its page is a leak. */
  stop: () => void
}

/** Module-level, not state: a timer is not something a component should re-render over. */
let timer: ReturnType<typeof setTimeout> | null = null
let delay = POLL_MS

function clearTimer(): void {
  if (timer !== null) clearTimeout(timer)
  timer = null
}

function running(scan: MoodBoardScanDetail | null): boolean {
  return scan !== null && SCAN_IN_PROGRESS.includes(scan.status)
}

export const useMoodBoardScanStore = create<MoodBoardScanStore>()((set, get) => {
  /** One poll, which schedules the next only while there is still something to watch. */
  const poll = async (boardId: string): Promise<void> => {
    try {
      const scan = await api.getMoodBoardScan(boardId)
      // A board switched mid-flight keeps the answer it asked for.
      if (get().boardId !== boardId) return
      set({ scan, status: 'ready', error: null })
      if (running(scan)) {
        delay = Math.min(delay * POLL_BACKOFF, POLL_MAX_MS)
        timer = setTimeout(() => void poll(boardId), delay)
      } else {
        clearTimer()
      }
    } catch (cause) {
      if (get().boardId !== boardId) return
      // A dropped poll is not a failed scan: it is still running on the server.
      set({ error: apiErrorMessage(cause) })
      delay = Math.min(delay * POLL_BACKOFF, POLL_MAX_MS)
      timer = setTimeout(() => void poll(boardId), delay)
    }
  }

  return {
    boardId: null,
    scan: null,
    status: 'idle',
    error: null,
    starting: false,

    load: async (boardId) => {
      clearTimer()
      delay = POLL_MS
      set({ boardId, status: 'loading', error: null, scan: null })
      await poll(boardId)
    },

    start: async (boardId) => {
      set({ starting: true, error: null })
      try {
        await api.startMoodBoardScan(boardId)
        clearTimer()
        delay = POLL_MS
        set({ starting: false })
        await poll(boardId)
      } catch (cause) {
        set({ starting: false, error: apiErrorMessage(cause) })
      }
    },

    removeObject: async (boardId, objectId) => {
      const previous = get().scan
      if (!previous) return
      // Gone from the grid at once; put back if the server disagreed.
      const objects: MoodBoardObjectSummary[] = previous.objects.filter((object) => object.id !== objectId)
      set({ scan: { ...previous, objects, objectCount: objects.length } })
      try {
        await api.deleteMoodBoardObject(boardId, objectId)
      } catch (cause) {
        set({ scan: previous, error: apiErrorMessage(cause) })
      }
    },

    stop: () => {
      clearTimer()
      set({ boardId: null, scan: null, status: 'idle', error: null })
    },
  }
})
