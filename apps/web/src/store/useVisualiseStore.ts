import { create } from 'zustand'
import type {
  AreaKind,
  BaseImage,
  EventFunction,
  RebriefVisualisationRequest,
  StyleSource,
  VisualisationDetail,
  VisualisationEstimate,
  VisualiseCanvasDetail,
  VisualiseCanvasSummary,
  VisualiseFolderSummary,
} from '@venue/shared'
import { CLEAN_IN_PROGRESS, VISUALISATION_IN_PROGRESS } from '@venue/shared'
import { api, apiErrorMessage, uploadWithProgress } from '../api/client'

const POLL_MS = 2000
const POLL_MAX_MS = 8000
const POLL_BACKOFF = 1.25

/**
 * Canvases and their runs, as the screen reads them.
 *
 * The open canvas is the one source of truth: its `runs` are the cache the
 * theme rail reads, so a theme already rendered is shown from here and never
 * generated twice by accident. A run in flight is polled with the scanner's
 * backoff and written back into that list as it moves — the page derives what
 * to show from the canvas alone and never holds a run of its own. Polling
 * stops itself on `ready` or `failed` and on `stop()` from the page's unmount;
 * the run itself carries on and is there when the canvas is opened again.
 */
interface VisualiseStore {
  readonly canvases: VisualiseCanvasSummary[]
  /** The folders those canvases are filed under; a canvas in none is Unfiled. */
  readonly folders: VisualiseFolderSummary[]
  readonly listStatus: 'idle' | 'loading' | 'ready' | 'error'
  readonly listError: string | null

  readonly canvas: VisualiseCanvasDetail | null
  readonly canvasStatus: 'idle' | 'loading' | 'ready' | 'error'
  readonly canvasError: string | null

  /** 0..1 while the venue photo is going up; null otherwise. */
  readonly uploadProgress: number | null
  /** Set while a generate, regenerate or rebrief request is in flight. */
  readonly busy: boolean
  readonly estimate: VisualisationEstimate | null

  loadCanvases: () => Promise<void>
  /** The folders, alongside the canvases; both are needed to group the list. */
  loadFolders: () => Promise<void>
  /** Makes the wedding the dialog described, picture and all; resolves to its id. */
  createFolder: (input: FolderFields) => Promise<string | null>
  /** Writes whichever of the three the caller passed; resolves false on a refusal. */
  updateFolder: (id: string, patch: Partial<FolderFields>) => Promise<boolean>
  /** Archives the folder. Its venues are untouched and reappear under Unfiled. */
  archiveFolder: (id: string) => Promise<void>
  loadEstimate: (count?: number) => Promise<void>
  /** Uploads the photo and makes the canvas in `folderId` (null for Unfiled); resolves to its id. */
  createCanvas: (file: File, folderId?: string | null) => Promise<string | null>
  openCanvas: (id: string) => Promise<void>
  /** What the canvas remembers — answers, source, base. Optimistic: a chip should not wait. */
  updateCanvas: (id: string, patch: { eventFunction?: EventFunction; areaKind?: AreaKind; name?: string; source?: StyleSource; baseImage?: BaseImage; folderId?: string | null }) => Promise<void>
  archiveCanvas: (id: string) => Promise<void>
  /** The one reference photo, onto the canvas; the source follows it. Resolves false with the error set. */
  uploadReference: (canvasId: string, file: File) => Promise<boolean>
  /** Asks for the bare room and watches the canvas until it arrives. */
  clean: (canvasId: string) => Promise<void>
  /**
   * Applies a theme — or, with null, the canvas's reference photo: a new run
   * on the open canvas, watched from the moment it exists. `notes` are the
   * user's words to the stylist; they outrank the theme and are optional.
   */
  generate: (canvasId: string, themeId: string | null, answers: { eventFunction: EventFunction; areaKind: AreaKind; notes?: string }) => Promise<string | null>
  regenerate: (runId: string) => Promise<string | null>
  /** One flagged look, tried again; the run is watched until the worker has judged the new attempt. */
  retryOutput: (runId: string, outputId: string) => Promise<string | null>
  rebrief: (runId: string, body: RebriefVisualisationRequest) => Promise<string | null>
  /** Polls this run while it is in progress; null stops. Idempotent, so an effect can call it freely. */
  watch: (runId: string | null) => void
  /** Polls the canvas while its cleaning job runs; null stops. */
  watchClean: (canvasId: string | null) => void
  /** The page is going; a poll outliving it is a leak. */
  stop: () => void
  clearError: () => void
}

/** Module-level, not state: a timer is not something a component should re-render over. */
let timer: ReturnType<typeof setTimeout> | null = null
let watching: string | null = null
let delay = POLL_MS
/** The cleaning job has its own clock: it can run while a look is watched, and outlive it. */
let cleanTimer: ReturnType<typeof setTimeout> | null = null
let cleaningCanvas: string | null = null
let cleanDelay = POLL_MS

function clearTimer(): void {
  if (timer !== null) clearTimeout(timer)
  timer = null
}

function clearCleanTimer(): void {
  if (cleanTimer !== null) clearTimeout(cleanTimer)
  cleanTimer = null
}

export function cleaning(canvas: { readonly cleanStatus: VisualiseCanvasDetail['cleanStatus'] } | null | undefined): boolean {
  return !!canvas && CLEAN_IN_PROGRESS.includes(canvas.cleanStatus)
}

export function running(run: { readonly status: VisualisationDetail['status'] } | null | undefined): boolean {
  return !!run && VISUALISATION_IN_PROGRESS.includes(run.status)
}

/** The canvas with one run replaced or, when it is new, put first. */
function withRun(canvas: VisualiseCanvasDetail, run: VisualisationDetail): VisualiseCanvasDetail {
  const known = canvas.runs.some((r) => r.id === run.id)
  return {
    ...canvas,
    runs: known ? canvas.runs.map((r) => (r.id === run.id ? run : r)) : [run, ...canvas.runs],
    lastRun: run,
    runCount: known ? canvas.runCount : canvas.runCount + 1,
  }
}

/** The three things a wedding is: what the dialog collects and the API takes. */
export interface FolderFields {
  readonly name: string
  readonly description: string
  readonly cover: File | null
}

/**
 * The multipart body both folder routes take.
 *
 * A description that is present but empty is sent as an empty field on
 * purpose — that is how the dialog clears one. An absent key means "leave it
 * alone", which is what a card's rename sends.
 */
function folderForm(fields: Partial<FolderFields>): FormData {
  const form = new FormData()
  if (fields.name !== undefined) form.append('name', fields.name)
  if (fields.description !== undefined) form.append('description', fields.description)
  if (fields.cover) form.append('cover', fields.cover)
  return form
}

const byName = (folders: readonly VisualiseFolderSummary[]): VisualiseFolderSummary[] =>
  [...folders].sort((a, b) => a.name.localeCompare(b.name))

export const useVisualiseStore = create<VisualiseStore>()((set, get) => {
  /** One poll, which schedules the next only while there is still something to watch. */
  const poll = async (id: string): Promise<void> => {
    try {
      const run = await api.getVisualisation(id)
      if (watching !== id) return
      const canvas = get().canvas
      if (canvas && canvas.id === run.canvasId) set({ canvas: withRun(canvas, run), canvasError: null })
      if (running(run)) {
        delay = Math.min(delay * POLL_BACKOFF, POLL_MAX_MS)
        timer = setTimeout(() => void poll(id), delay)
      } else {
        clearTimer()
        watching = null
        // Costs settle after the row does; one more read gets the final figures.
        if (canvas) void get().openCanvas(canvas.id)
      }
    } catch (cause) {
      if (watching !== id) return
      // A dropped poll is not a failed run: it is still going on the server.
      set({ canvasError: apiErrorMessage(cause) })
      delay = Math.min(delay * POLL_BACKOFF, POLL_MAX_MS)
      timer = setTimeout(() => void poll(id), delay)
    }
  }

  /** One poll of the canvas for its cleaning job, scheduling the next while it is still running. */
  const pollClean = async (id: string): Promise<void> => {
    try {
      const canvas = await api.getCanvas(id)
      if (cleaningCanvas !== id) return
      if (get().canvas?.id === id) set({ canvas, canvasError: null })
      if (cleaning(canvas)) {
        cleanDelay = Math.min(cleanDelay * POLL_BACKOFF, POLL_MAX_MS)
        cleanTimer = setTimeout(() => void pollClean(id), cleanDelay)
      } else {
        clearCleanTimer()
        cleaningCanvas = null
      }
    } catch (cause) {
      if (cleaningCanvas !== id) return
      set({ canvasError: apiErrorMessage(cause) })
      cleanDelay = Math.min(cleanDelay * POLL_BACKOFF, POLL_MAX_MS)
      cleanTimer = setTimeout(() => void pollClean(id), cleanDelay)
    }
  }

  /** A run that has just been made: into the cache, and watched. */
  const adopt = (run: VisualisationDetail): void => {
    const canvas = get().canvas
    if (canvas && canvas.id === run.canvasId) set({ canvas: withRun(canvas, run) })
    get().watch(run.id)
  }

  return {
    canvases: [],
    folders: [],
    listStatus: 'idle',
    listError: null,
    canvas: null,
    canvasStatus: 'idle',
    canvasError: null,
    uploadProgress: null,
    busy: false,
    estimate: null,

    loadCanvases: async () => {
      set({ listStatus: 'loading', listError: null })
      try {
        set({ canvases: await api.listCanvases(), listStatus: 'ready' })
      } catch (cause) {
        set({ listStatus: 'error', listError: apiErrorMessage(cause) })
      }
    },

    loadEstimate: async (count) => {
      try {
        set({ estimate: await api.visualiseEstimate(count) })
      } catch {
        // The button then says "…" until it can say a number; a missing estimate is not an error worth showing.
      }
    },

    createCanvas: async (file, folderId) => {
      set({ uploadProgress: 0, listError: null })
      const form = new FormData()
      form.append('venue', file, file.name)
      if (folderId) form.append('folderId', folderId)
      try {
        const canvas = await uploadWithProgress<VisualiseCanvasDetail>('/visualise/canvases', form, (fraction) => set({ uploadProgress: fraction }))
        set({ uploadProgress: null, canvas, canvasStatus: 'ready', canvasError: null, canvases: [canvas, ...get().canvases] })
        return canvas.id
      } catch (cause) {
        set({ uploadProgress: null, listError: apiErrorMessage(cause) })
        return null
      }
    },

    openCanvas: async (id) => {
      const known = get().canvas?.id === id
      set({ canvasStatus: known ? 'ready' : 'loading', canvasError: null, ...(known ? {} : { canvas: null }) })
      try {
        const canvas = await api.getCanvas(id)
        // Opened, then left, before the answer came: it is not this one any more.
        if (get().canvasStatus === 'idle') return
        set({ canvas, canvasStatus: 'ready' })
        // A clean left running last time is picked up where it was.
        if (cleaning(canvas)) get().watchClean(canvas.id)
      } catch (cause) {
        set({ canvasStatus: 'error', canvasError: apiErrorMessage(cause) })
      }
    },

    /**
     * Optimistic on both the open canvas and its card in the list.
     *
     * The list matters as much as the detail now: renaming and moving are done
     * from the cards, and patching only the open canvas left the card showing
     * the old name until the next poll.
     */
    updateCanvas: async (id, patch) => {
      const before = get().canvas
      const previousList = get().canvases
      if (before?.id === id) set({ canvas: { ...before, ...patch } })
      set({ canvases: previousList.map((item) => (item.id === id ? { ...item, ...patch } : item)) })
      try {
        const canvas = await api.updateCanvas(id, patch)
        if (get().canvas?.id === id) set({ canvas: { ...canvas, runs: get().canvas?.runs ?? canvas.runs } })
        // The server may have renamed it for us — the name follows the event
        // function until someone types one — so the card takes what came back.
        set({ canvases: get().canvases.map((item) => (item.id === id ? { ...item, ...canvas, lastRun: item.lastRun } : item)) })
      } catch (cause) {
        if (before && get().canvas?.id === id) set({ canvas: before })
        set({ canvases: previousList, canvasError: apiErrorMessage(cause) })
      }
    },

    loadFolders: async () => {
      try {
        set({ folders: await api.listFolders() })
      } catch (cause) {
        set({ listError: apiErrorMessage(cause) })
      }
    },

    // Not optimistic, unlike the edits below: there is a file to upload and a
    // name the server may have de-duplicated, and the page navigates into
    // whatever comes back — so it waits for the real row.
    // Not optimistic, unlike the edits below: there is a file to upload and a
    // name the server may have de-duplicated, and the page navigates into
    // whatever comes back — so it waits for the real row.
    createFolder: async (fields) => {
      try {
        const folder = await api.createFolder(folderForm(fields))
        set({ folders: byName([...get().folders, folder]) })
        return folder.id
      } catch (cause) {
        set({ listError: apiErrorMessage(cause) })
        return null
      }
    },

    updateFolder: async (id, patch) => {
      const previous = get().folders
      try {
        const folder = await api.updateFolder(id, folderForm(patch))
        set({ folders: byName(previous.map((entry) => (entry.id === id ? folder : entry))) })
        return true
      } catch (cause) {
        set({ folders: previous, listError: apiErrorMessage(cause) })
        return false
      }
    },

    /** The venues stay where they are: with the folder gone they simply read as Unfiled. */
    archiveFolder: async (id) => {
      const previous = get().folders
      set({ folders: previous.filter((folder) => folder.id !== id) })
      try {
        await api.archiveFolder(id)
      } catch (cause) {
        set({ folders: previous, listError: apiErrorMessage(cause) })
      }
    },

    archiveCanvas: async (id) => {
      const previous = get().canvases
      set({ canvases: previous.filter((item) => item.id !== id) })
      try {
        await api.archiveCanvas(id)
      } catch (cause) {
        set({ canvases: previous, listError: apiErrorMessage(cause) })
      }
    },

    uploadReference: async (canvasId, file) => {
      set({ uploadProgress: 0, canvasError: null })
      const form = new FormData()
      form.append('reference', file, file.name)
      try {
        const canvas = await uploadWithProgress<VisualiseCanvasDetail>(`/visualise/canvases/${canvasId}/reference`, form, (fraction) => set({ uploadProgress: fraction }))
        set({ uploadProgress: null, ...(get().canvas?.id === canvasId ? { canvas } : {}) })
        return true
      } catch (cause) {
        set({ uploadProgress: null, canvasError: apiErrorMessage(cause) })
        return false
      }
    },

    clean: async (canvasId) => {
      set({ busy: true, canvasError: null })
      try {
        const canvas = await api.cleanCanvas(canvasId)
        set({ busy: false, ...(get().canvas?.id === canvasId ? { canvas } : {}) })
        get().watchClean(canvasId)
      } catch (cause) {
        set({ busy: false, canvasError: apiErrorMessage(cause) })
      }
    },

    generate: async (canvasId, themeId, answers) => {
      set({ busy: true, canvasError: null })
      try {
        const { notes, ...remembered } = answers
        const run = await api.createRun(canvasId, { ...(themeId ? { themeId } : {}), ...remembered, ...(notes?.trim() ? { notes: notes.trim() } : {}) })
        const canvas = get().canvas
        if (canvas?.id === canvasId) set({ canvas: { ...canvas, ...remembered, source: themeId ? 'moodboard' : 'reference' } })
        set({ busy: false })
        adopt(run)
        return run.id
      } catch (cause) {
        set({ busy: false, canvasError: apiErrorMessage(cause) })
        return null
      }
    },

    regenerate: async (runId) => {
      set({ busy: true, canvasError: null })
      try {
        const run = await api.regenerateVisualisation(runId)
        set({ busy: false })
        adopt(run)
        return run.id
      } catch (cause) {
        set({ busy: false, canvasError: apiErrorMessage(cause) })
        return null
      }
    },

    retryOutput: async (runId, outputId) => {
      set({ busy: true, canvasError: null })
      try {
        const run = await api.retryVisualisationOutput(runId, outputId)
        set({ busy: false })
        adopt(run)
        return run.id
      } catch (cause) {
        set({ busy: false, canvasError: apiErrorMessage(cause) })
        return null
      }
    },

    rebrief: async (runId, body) => {
      set({ busy: true, canvasError: null })
      try {
        const run = await api.rebriefVisualisation(runId, body)
        set({ busy: false })
        adopt(run)
        return run.id
      } catch (cause) {
        set({ busy: false, canvasError: apiErrorMessage(cause) })
        return null
      }
    },

    watch: (runId) => {
      if (runId === watching) return
      clearTimer()
      watching = runId
      delay = POLL_MS
      if (runId) timer = setTimeout(() => void poll(runId), delay)
    },

    watchClean: (canvasId) => {
      if (canvasId === cleaningCanvas) return
      clearCleanTimer()
      cleaningCanvas = canvasId
      cleanDelay = POLL_MS
      if (canvasId) cleanTimer = setTimeout(() => void pollClean(canvasId), cleanDelay)
    },

    stop: () => {
      clearTimer()
      watching = null
      clearCleanTimer()
      cleaningCanvas = null
      set({ canvasStatus: 'idle' })
    },

    clearError: () => set({ canvasError: null, listError: null }),
  }
})
