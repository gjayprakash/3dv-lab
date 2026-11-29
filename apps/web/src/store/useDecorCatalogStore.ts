import { create } from 'zustand'
import type { DecorDefinition, DecorUsage, UpdateDecorRequest } from '@venue/shared'
import { ApiRequestError, api, apiErrorMessage } from '../api/client'

/**
 * The object catalogue, as the API serves it to this user: the defaults
 * everyone has plus their own uploads.
 *
 * Loaded once per signed-in session, not per page — every part of the studio
 * that names a piece reads from here. `byId` also holds items that are not in
 * the list: a scene saved while an item existed still names it after it was
 * archived, and `resolve` fetches such an id once so the piece keeps
 * rendering. An id the server does not know is remembered as missing rather
 * than asked for again on every render.
 *
 * The user's own items are edited through here too. `upload` and `update`
 * throw, since the form that called them owns the wording of its error; the
 * rest set `error` for the page to show. `remove` is optimistic, like a
 * preset's, and puts the item back if the server refused.
 *
 * Deleting is archiving: the item moves from `items` to `archived`, stays in
 * `byId` with its `archivedAt` set so every placement of it keeps rendering,
 * and can be restored. Only an archived item no project places can be
 * removed for good, which the server decides.
 */
export interface DecorCatalogStore {
  /** Placeable items, defaults first. */
  readonly items: DecorDefinition[]
  /** The user's deleted items, filled by `load(true)`. */
  readonly archived: DecorDefinition[]
  /** Everything known by id, listed or resolved. */
  readonly byId: ReadonlyMap<string, DecorDefinition>
  readonly status: 'idle' | 'loading' | 'ready' | 'error'
  readonly error: string | null
  /** Set while a model is on its way to the server. */
  readonly uploading: boolean

  /** With `includeArchived`, the deleted items too; the Objects page asks, the shell does not. */
  load: (includeArchived?: boolean) => Promise<void>
  /** One item by id, from the map or the server; null when the server has never heard of it. */
  resolve: (id: string) => Promise<DecorDefinition | null>
  /** The multipart body the modal built: `model`, optional `thumbnail`, JSON `meta`. Throws on refusal. */
  upload: (form: FormData) => Promise<DecorDefinition>
  update: (id: string, body: UpdateDecorRequest) => Promise<DecorDefinition>
  /** Archives one of the user's own items. */
  remove: (id: string) => Promise<void>
  restore: (id: string) => Promise<void>
  /** Removes an archived item and its files for good; the server refuses while a project still places it. */
  removePermanently: (id: string) => Promise<void>
  /** Which projects place an item. Throws; the confirmation that asked owns the wording. */
  usage: (id: string) => Promise<DecorUsage>
}

/** In-flight lookups, so twenty placements of one archived chair make one request. */
const pending = new Map<string, Promise<DecorDefinition | null>>()
const missing = new Set<string>()

export const useDecorCatalogStore = create<DecorCatalogStore>()((set, get) => ({
  items: [],
  archived: [],
  byId: new Map(),
  status: 'idle',
  error: null,
  uploading: false,

  load: async (includeArchived = false) => {
    set({ status: 'loading', error: null })
    try {
      const listed = await api.listDecor(includeArchived)
      // Resolved items survive a reload: they are not in the list by design.
      const byId = new Map(get().byId)
      for (const item of listed) byId.set(item.id, item)
      set({
        items: listed.filter((item) => item.archivedAt === null),
        ...(includeArchived ? { archived: listed.filter((item) => item.archivedAt !== null) } : {}),
        byId,
        status: 'ready',
      })
    } catch (cause) {
      set({ status: 'error', error: apiErrorMessage(cause) })
    }
  },

  resolve: (id) => {
    const known = get().byId.get(id)
    if (known) return Promise.resolve(known)
    if (missing.has(id)) return Promise.resolve(null)
    const inFlight = pending.get(id)
    if (inFlight) return inFlight
    const request = api
      .getDecor(id)
      .then((item) => {
        set((state) => ({ byId: new Map(state.byId).set(item.id, item) }))
        return item
      })
      .catch((cause: unknown) => {
        if (cause instanceof ApiRequestError && cause.status === 404) missing.add(id)
        return null
      })
      .finally(() => pending.delete(id))
    pending.set(id, request)
    return request
  },

  upload: async (form) => {
    set({ uploading: true })
    try {
      const created = await api.uploadDecor(form)
      // The server lists a user's items after the defaults, oldest first, so a new one goes last.
      set((state) => ({ items: [...state.items, created], byId: new Map(state.byId).set(created.id, created) }))
      return created
    } finally {
      set({ uploading: false })
    }
  },

  update: async (id, body) => {
    const updated = await api.updateDecor(id, body)
    set((state) => ({
      items: state.items.map((item) => (item.id === id ? updated : item)),
      byId: new Map(state.byId).set(id, updated),
    }))
    return updated
  },

  remove: async (id) => {
    const { items: previous, archived: previousArchived, byId: previousById } = get()
    const item = previous.find((entry) => entry.id === id)
    if (!item) return
    // Archived as of now; the server's own stamp arrives with the next load.
    const deleted: DecorDefinition = { ...item, archivedAt: new Date().toISOString() }
    set({
      items: previous.filter((entry) => entry.id !== id),
      archived: [...previousArchived, deleted],
      byId: new Map(previousById).set(id, deleted),
    })
    try {
      await api.deleteDecor(id)
    } catch (cause) {
      set({ items: previous, archived: previousArchived, byId: previousById, error: apiErrorMessage(cause) })
    }
  },

  restore: async (id) => {
    try {
      const restored = await api.restoreDecor(id)
      set((state) => ({
        archived: state.archived.filter((entry) => entry.id !== id),
        items: [...state.items.filter((entry) => entry.id !== id), restored],
        byId: new Map(state.byId).set(id, restored),
        error: null,
      }))
    } catch (cause) {
      set({ error: apiErrorMessage(cause) })
    }
  },

  removePermanently: async (id) => {
    try {
      await api.deleteDecor(id, true)
      set((state) => {
        const byId = new Map(state.byId)
        byId.delete(id)
        return { archived: state.archived.filter((entry) => entry.id !== id), byId, error: null }
      })
    } catch (cause) {
      set({ error: apiErrorMessage(cause) })
    }
  },

  usage: (id) => api.decorUsage(id),
}))
