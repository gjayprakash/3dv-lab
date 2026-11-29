import { create } from 'zustand'
import type { StudioSectionId } from '../components/ui/studioSections'
import { useStore } from './useStore'

/**
 * What the studio is showing on a phone, where the tools and the room cannot
 * share the screen.
 *
 * Its own store rather than a corner of `useVenueStore`, because none of it
 * belongs to the venue: which half of the studio is on screen is not part of
 * a project, is never saved, and must not mark one dirty.
 */
export interface StudioUiStore {
  readonly mobileView: 'library' | 'model'
  /** Set while the library should open a particular group and scroll to it. */
  readonly focusSection: StudioSectionId | null
  /**
   * Whether the plan editor has the left half of the room.
   *
   * Here rather than in `useVenueStore` for the same reason as the rest of
   * this store: having the editor open is not part of a project and must not
   * mark one dirty. Nothing about an edit is saved by opening or closing it —
   * the walls are in `useStore` and save with the scene as they always have.
   */
  readonly planEditorOpen: boolean
  /** Share of the width the editor takes, 0.25 to 0.75. */
  readonly planEditorSplit: number
  /**
   * The walls picked out, by path id.
   *
   * One set for both views. Selecting a wall on the 2D canvas lights it up in
   * the room and puts the gizmos on it; clicking it in the room highlights it
   * on the canvas. Two selections that drift apart would make the two views
   * read as two tools.
   */
  readonly selectedWalls: ReadonlySet<string>

  setMobileView: (view: 'library' | 'model') => void
  /** Sends the phone to the library, at this group. */
  openSection: (id: StudioSectionId) => void
  /** Called by the library once it has scrolled, so asking for the same group again works. */
  clearFocus: () => void
  openPlanEditor: () => void
  closePlanEditor: () => void
  setSelectedWalls: (ids: readonly string[]) => void
  toggleSelectedWall: (id: string, additive: boolean) => void
  setPlanEditorSplit: (fraction: number) => void
}

export const useStudioUiStore = create<StudioUiStore>()((set) => ({
  // The room is the point of the studio; the library is where you go to change it.
  mobileView: 'model',
  focusSection: null,
  planEditorOpen: false,
  planEditorSplit: 0.45,
  selectedWalls: new Set<string>(),

  setMobileView: (mobileView) => set({ mobileView }),
  openSection: (focusSection) => set({ mobileView: 'library', focusSection }),
  clearFocus: () => set({ focusSection: null }),

  /**
   * Opens the editor, and leaves Walk mode if that is where the user was.
   *
   * Editing and walking must not coexist. Rapier samples a body's child
   * geometry once, at mount, so every edit has to replace the venue's body for
   * the colliders to follow the walls — and replacing the body the player is
   * standing on, mid-step, is how you fall through a floor. Orbit does not
   * step the world at all (`Physics` is paused unless walking), so rebuilding
   * there costs nothing and cannot drop anybody.
   *
   * It is also the right answer for the person: nudging a wall you are
   * standing against is not something you can see.
   */
  openPlanEditor: () => {
    const view = useStore.getState()
    if (view.viewMode !== 'orbit') view.setViewMode('orbit')
    set({ planEditorOpen: true })
  },
  /** Which walls are picked, shared by the 2D canvas and the 3D gizmos. */
  setSelectedWalls: (ids) => set({ selectedWalls: new Set(ids) }),
  toggleSelectedWall: (id, additive) =>
    set((state) => {
      if (!additive) return { selectedWalls: new Set([id]) }
      const next = new Set(state.selectedWalls)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return { selectedWalls: next }
    }),
  closePlanEditor: () => set({ planEditorOpen: false }),
  setPlanEditorSplit: (fraction) => set({ planEditorSplit: Math.min(0.75, Math.max(0.25, fraction)) }),
}))
