import { create } from 'zustand'
import type { ProjectDetail } from '@venue/shared'
import { ApiRequestError, api } from '../api/client'
import { applySceneDocument, buildSceneDocument, resetStudio } from '../utils/sceneDocument'
import { useProjectsStore } from './useProjectsStore'

/** The project currently open in the studio. */
export interface ProjectStore {
  readonly project: ProjectDetail | null
  readonly status: 'idle' | 'loading' | 'ready' | 'error'
  readonly error: string | null
  readonly saving: boolean
  /** True when the studio has changed since the last successful save. */
  readonly dirty: boolean
  readonly lastSavedAt: string | null

  open: (id: string) => Promise<void>
  save: () => Promise<boolean>
  markDirty: () => void
  close: () => void
}

function messageFor(cause: unknown): string {
  if (cause instanceof ApiRequestError) return cause.message
  return 'Could not reach the server.'
}

export const useProjectStore = create<ProjectStore>()((set, get) => ({
  project: null,
  status: 'idle',
  error: null,
  saving: false,
  dirty: false,
  lastSavedAt: null,

  open: async (id) => {
    set({ status: 'loading', error: null, project: null, dirty: false })
    try {
      const project = await api.getProject(id)
      // Hydrating the studio fires store subscriptions, so `dirty` is cleared
      // *after* the scene is in place — otherwise loading looks like an edit.
      await applySceneDocument(project.scene)
      set({ project, status: 'ready', dirty: false, lastSavedAt: project.updatedAt })
    } catch (cause) {
      resetStudio()
      set({ status: 'error', error: messageFor(cause) })
    }
  },

  save: async () => {
    const { project } = get()
    if (!project) return false
    set({ saving: true, error: null })
    try {
      const updated = await api.updateProject(project.id, { scene: buildSceneDocument() })
      set({ project: updated, saving: false, dirty: false, lastSavedAt: updated.updatedAt })
      // Keep the projects list's counts and ordering honest without a refetch.
      useProjectsStore.getState().replace(updated)
      return true
    } catch (cause) {
      set({ saving: false, error: messageFor(cause) })
      return false
    }
  },

  markDirty: () => {
    if (get().status === 'ready' && !get().dirty) set({ dirty: true })
  },

  close: () => {
    resetStudio()
    set({ project: null, status: 'idle', error: null, dirty: false, lastSavedAt: null })
  },
}))
