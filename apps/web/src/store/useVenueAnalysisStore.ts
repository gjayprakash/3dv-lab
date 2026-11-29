import { create } from 'zustand'
import type { VenueAnalysis } from '@venue/shared'
import type { WallPath } from '../types'
import { api } from '../api/client'
import type { PlanBounds } from '../utils/wallGeometry'
import { buildPlanGeometry } from '../utils/tour/geometry'
import { deriveSemantics, planHashOf } from '../utils/tour/semantics'

/**
 * What a model concluded about this venue, fetched once per plan.
 *
 * The same answer the tour uses. It is asked for when a plan is loaded, not
 * when a preset is pressed: a preset has to be instant and free, so it reads
 * whatever is already here and falls back to reading the room graph itself
 * when nothing is. The geometry hash is the key at both ends — an unchanged
 * plan is answered from the project row without a model call, and a plan this
 * store has already seen is not even asked about.
 */
export interface VenueAnalysisStore {
  readonly planHash: string | null
  readonly analysis: VenueAnalysis | null
  /** Middle of each analysed room, for matching it to the room graph decorate found. */
  readonly centres: Readonly<Record<string, readonly [number, number]>>
  readonly status: 'idle' | 'loading' | 'ready'

  /** Fetches the analysis for this plan if it is not already held. */
  load: (projectId: string, wallPaths: readonly WallPath[], bounds: PlanBounds, wallIds: readonly string[]) => Promise<void>
  clear: () => void
}

export const useVenueAnalysisStore = create<VenueAnalysisStore>()((set, get) => ({
  planHash: null,
  analysis: null,
  centres: {},
  status: 'idle',

  load: async (projectId, wallPaths, bounds, wallIds) => {
    const geometry = buildPlanGeometry(wallPaths, bounds)
    if (geometry.rooms.length === 0) return
    const planHash = planHashOf(geometry)
    if (get().planHash === planHash && get().status !== 'idle') return

    const centres = Object.fromEntries(geometry.rooms.map((room) => [room.id, [room.centre.x, room.centre.y] as const]))
    // The plan's own reading of itself, so a preset works before — and if —
    // the model ever answers.
    const derived = deriveSemantics(geometry)
    set({ planHash, analysis: derived, centres, status: 'loading' })

    try {
      const answer = await api.venueAnalysis(projectId, {
        planHash,
        rooms: geometry.rooms.map((room) => ({
          id: room.id,
          centre: [room.centre.x, room.centre.y] as const,
          area: room.area,
          furniture: [],
        })),
        openings: geometry.openings.map((opening) => ({
          id: opening.id,
          rooms: [...opening.rooms],
          at: [opening.at.x, opening.at.y] as const,
          width: opening.width,
          exterior: opening.exterior,
        })),
        walls: [...wallIds],
      })
      // A later plan may have loaded while this was in flight.
      if (get().planHash !== planHash) return
      set({ analysis: answer ?? derived, status: 'ready' })
    } catch {
      // The geometric reading stands; nothing about a preset waits on this.
      if (get().planHash === planHash) set({ status: 'ready' })
    }
  },

  clear: () => set({ planHash: null, analysis: null, centres: {}, status: 'idle' }),
}))
