import { create } from 'zustand'
import type { ProjectSummary } from '@venue/shared'
import { ApiRequestError, api } from '../api/client'

export interface ProjectsStore {
  readonly items: ProjectSummary[]
  readonly status: 'idle' | 'loading' | 'ready' | 'error'
  readonly error: string | null
  readonly creating: boolean

  load: () => Promise<void>
  create: (name: string, description?: string) => Promise<string | null>
  remove: (id: string) => Promise<void>
  /** Keeps the list in step after a save without a round trip. */
  replace: (summary: ProjectSummary) => void
}

function messageFor(cause: unknown): string {
  if (cause instanceof ApiRequestError) return cause.message
  return 'Could not reach the server.'
}

export const useProjectsStore = create<ProjectsStore>()((set) => ({
  items: [],
  status: 'idle',
  error: null,
  creating: false,

  load: async () => {
    set({ status: 'loading', error: null })
    try {
      set({ items: await api.listProjects(), status: 'ready' })
    } catch (cause) {
      set({ status: 'error', error: messageFor(cause) })
    }
  },

  create: async (name, description) => {
    set({ creating: true, error: null })
    try {
      const project = await api.createProject({ name, ...(description ? { description } : {}) })
      set((state) => ({ items: [project, ...state.items], creating: false }))
      return project.id
    } catch (cause) {
      set({ creating: false, error: messageFor(cause) })
      return null
    }
  },

  remove: async (id) => {
    // Optimistic: the row disappears immediately and is restored if the
    // request fails, which is the right trade for a destructive action the
    // user just confirmed.
    const previous = useProjectsStore.getState().items
    set({ items: previous.filter((item) => item.id !== id) })
    try {
      await api.deleteProject(id)
    } catch (cause) {
      set({ items: previous, error: messageFor(cause) })
    }
  },

  replace: (summary) =>
    set((state) => ({
      items: state.items.map((item) => (item.id === summary.id ? summary : item)),
    })),
}))
