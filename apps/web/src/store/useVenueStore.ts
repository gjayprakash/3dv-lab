import { create } from 'zustand'
import type * as THREE from 'three'
import type { Vector3Tuple } from '../types'
import type {
  DecorColors,
  DecorSlotId,
  MoodBoardState,
  PlacedDecor,
  SurfaceColors,
  SurfaceId,
  Swatch,
} from '../types/venue'
import { FALLBACK_PALETTE } from '../utils/moodBoard'
import { DEFAULT_THEME_ID, getTheme } from '../assets/themes'
import { defaultDecorColors, isPlaceable } from '../utils/decorCatalog'
import { useDecorCatalogStore } from './useDecorCatalogStore'
import type { SnapGuide } from '../utils/decorSnap'

export type DecorPatch = Partial<Pick<PlacedDecor, 'position' | 'rotationY' | 'scale' | 'name' | 'locked'>>
export type GizmoMode = 'translate' | 'rotate' | 'scale'

/** What "Decorate with AI" replaces, kept so one click puts it all back. */
export interface DecorateSnapshot {
  readonly decor: PlacedDecor[]
  readonly surfaceColors: SurfaceColors
  readonly texturedSurfaces: SurfaceId[]
}

/**
 * How a plan lands on top of what is already placed: `replace` clears the
 * room first, `keep` leaves the user's own items and swaps only the planner's.
 */
export type ApplyPlanMode = 'replace' | 'keep'

/**
 * Only explicitly themed surfaces are stored. Anything absent falls back to its
 * kind's default, so loading a different floor plan — which produces a whole
 * new set of wall surfaces — needs no migration of this map.
 */
const NO_SURFACE_COLORS: SurfaceColors = {}

const EMPTY_MOOD_BOARD: MoodBoardState = {
  status: 'empty',
  id: null,
  fileName: null,
  pageCount: 0,
  // Never leave the UI without a palette: the theme controls stay usable
  // before any upload, and after a failed one.
  swatches: FALLBACK_PALETTE,
  texture: null,
  preview: null,
  suggestedDecorIds: [],
  error: null,
  usingFallbackPalette: true,
}

export interface VenueStore {
  readonly moodBoard: MoodBoardState
  /** Built-in palette in use while no mood board is loaded. */
  readonly activeThemeId: string
  readonly surfaceColors: SurfaceColors
  /** Surfaces currently showing the mood-board image instead of a flat colour. */
  readonly texturedSurfaces: readonly SurfaceId[]
  readonly selectedSurfaceId: SurfaceId | null
  readonly decor: PlacedDecor[]
  readonly selectedDecorId: string | null
  /** Decor armed by a library click, placed on the next click in the venue. */
  readonly pendingDecorId: string | null
  readonly gizmoMode: GizmoMode
  /**
   * The room as it was before the first "Decorate with AI" of a run. Held
   * across the placeholder and the model's answer, and across "Try another",
   * so Undo always returns to the user's own arrangement rather than to the
   * previous machine one.
   */
  readonly lastDecorateSnapshot: DecorateSnapshot | null

  // ---- undoing a hand edit -------------------------------------------------
  /**
   * Arrangements to go back to, oldest first. Never saved with the scene: a
   * project reopened cannot be undone to how it was a week ago.
   */
  readonly decorPast: readonly DecorateSnapshot[]
  readonly decorFuture: readonly DecorateSnapshot[]
  readonly canUndoEdit: boolean
  readonly canRedoEdit: boolean
  /**
   * What the last edit was, so a run of the same one is one entry.
   * Bookkeeping rather than something to read; `commitDecorEdit` clears it.
   */
  readonly editKey: string | null
  /**
   * True while a transform is under the hand.
   *
   * Only the toolbar reads it, to get out of the way: a panel jittering along
   * with a dragged object is noise. Transient, never saved.
   */
  readonly draggingDecor: boolean
  /** Lines to draw through whatever a dragged piece has lined up with. */
  readonly snapGuides: readonly SnapGuide[]

  /** Applies a board from the user's library, with its texture already built. */
  applyMoodBoard: (board: {
    id: string
    fileName: string
    pageCount: number
    swatches: Swatch[]
    preview: string
    texture: THREE.CanvasTexture | null
  }) => void
  failMoodBoard: (error: string) => void
  clearMoodBoard: () => void

  selectSurface: (id: SurfaceId | null) => void
  setSurfaceColor: (id: SurfaceId, hex: string) => void
  /** Paints several surfaces at once, e.g. every wall in the plan. */
  setManySurfaceColors: (ids: readonly SurfaceId[], hex: string) => void
  toggleSurfaceTexture: (id: SurfaceId) => void
  resetSurfaces: () => void

  addDecor: (decorId: string, position: Vector3Tuple) => string | null
  removeDecor: (id: string) => void
  duplicateDecor: (id: string) => string | null
  toggleDecorVisibility: (id: string) => void
  selectDecor: (id: string | null) => void
  updateDecor: (id: string, patch: DecorPatch) => void
  setDecorColor: (id: string, slot: DecorSlotId, hex: string) => void
  setDecorLight: (id: string, intensity: number) => void
  setActiveTheme: (themeId: string) => void
  /** Replaces the whole decoration state when a saved project is opened. */
  hydrate: (snapshot: {
    moodBoard: {
      id: string | null
      fileName: string | null
      swatches: Swatch[]
      preview: string | null
      pageCount: number
      texture: THREE.CanvasTexture | null
    } | null
    activeThemeId: string
    surfaceColors: SurfaceColors
    texturedSurfaces: SurfaceId[]
    decor: PlacedDecor[]
  }) => void
  /** Returns to a blank venue, for opening a new project. */
  resetAll: () => void
  setPendingDecor: (decorId: string | null) => void
  setGizmoMode: (mode: GizmoMode) => void
  undoEdit: () => void
  redoEdit: () => void
  /**
   * Ends the current coalescing window.
   *
   * A drag writes a transform on every pointer move and one undo should take
   * back the whole drag, so consecutive edits of the same kind to the same
   * item fold into one entry. Call this when the drag ends.
   */
  commitDecorEdit: () => void
  setDraggingDecor: (dragging: boolean) => void
  setSnapGuides: (guides: readonly SnapGuide[]) => void
  clearDecor: () => void

  /**
   * Lands a decoration plan: its items and its surface colours in one update,
   * taking the snapshot first if none is held.
   */
  applyPlan: (
    items: readonly PlacedDecor[],
    surfaces: { readonly colors: SurfaceColors; readonly textured: readonly SurfaceId[] },
    mode: ApplyPlanMode,
  ) => void
  /** Restores the snapshot and forgets it. */
  undoDecorate: () => void
  /** Removes only what the planner placed; the user's own items stay. */
  clearAiDecor: () => void
}

function createId(): string {
  return crypto.randomUUID()
}

function nextName(decor: readonly PlacedDecor[], decorId: string, base: string): string {
  return `${base} ${decor.filter((item) => item.decorId === decorId).length + 1}`
}

/** How far back a hand edit can be taken. Snapshots are arrays of small objects. */
const EDIT_HISTORY = 50

type EditHistory = Pick<VenueStore, 'decorPast' | 'decorFuture' | 'canUndoEdit' | 'canRedoEdit' | 'editKey'>

/** The parts of the room a hand edit can change. */
function arrangementOf(state: VenueStore): DecorateSnapshot {
  return {
    decor: state.decor,
    surfaceColors: state.surfaceColors,
    texturedSurfaces: [...state.texturedSurfaces],
  }
}

/**
 * Files the arrangement about to be replaced, unless this edit continues the
 * last one.
 *
 * `key` is null for an edit that always gets its own entry, and something
 * stable — `move:abc123` — for one that should fold into a run of itself. A
 * drag writes a transform per pointer event and must cost one undo, not sixty.
 *
 * A decorate pass uses the key `decorate`, which is what keeps the promise
 * `lastDecorateSnapshot` was written for: pressing "Try another" three times
 * folds into the one entry, so going back lands on the arrangement the person
 * made rather than on the machine's previous attempt.
 */
function rememberEdit(state: VenueStore, key: string | null): EditHistory {
  const continuing = key !== null && key === state.editKey
  const decorPast = continuing
    ? state.decorPast
    : [...state.decorPast, arrangementOf(state)].slice(-EDIT_HISTORY)
  return { decorPast, decorFuture: [], canUndoEdit: decorPast.length > 0, canRedoEdit: false, editKey: key }
}

export const useVenueStore = create<VenueStore>()((set, get) => ({
  moodBoard: EMPTY_MOOD_BOARD,
  activeThemeId: DEFAULT_THEME_ID,
  surfaceColors: NO_SURFACE_COLORS,
  texturedSurfaces: [],
  selectedSurfaceId: null,
  decor: [],
  selectedDecorId: null,
  pendingDecorId: null,
  gizmoMode: 'translate',
  decorPast: [],
  decorFuture: [],
  canUndoEdit: false,
  canRedoEdit: false,
  editKey: null,
  draggingDecor: false,
  snapGuides: [],
  lastDecorateSnapshot: null,

  // A failed parse keeps the app usable on the fallback palette rather than
  // leaving the theme controls empty.
  applyMoodBoard: (board) =>
    set((state) => {
      state.moodBoard.texture?.dispose()
      return {
        moodBoard: {
          status: 'ready',
          id: board.id,
          fileName: board.fileName,
          pageCount: board.pageCount,
          swatches: board.swatches,
          texture: board.texture,
          preview: board.preview,
          suggestedDecorIds: [],
          error: null,
          usingFallbackPalette: false,
        },
      }
    }),

  failMoodBoard: (error) =>
    set((state) => {
      state.moodBoard.texture?.dispose()
      return {
        moodBoard: {
          ...EMPTY_MOOD_BOARD,
          status: 'error',
          fileName: state.moodBoard.fileName,
          error,
        },
      }
    }),

  clearMoodBoard: () =>
    set((state) => {
      state.moodBoard.texture?.dispose()
      return { moodBoard: EMPTY_MOOD_BOARD, texturedSurfaces: [] }
    }),

  selectSurface: (selectedSurfaceId) => set({ selectedSurfaceId }),

  setSurfaceColor: (id, hex) =>
    set((state) => ({ surfaceColors: { ...state.surfaceColors, [id]: hex } })),

  setManySurfaceColors: (ids, hex) =>
    set((state) => {
      const next: Record<SurfaceId, string> = { ...state.surfaceColors }
      for (const id of ids) next[id] = hex
      return { surfaceColors: next }
    }),

  toggleSurfaceTexture: (id) =>
    set((state) => ({
      texturedSurfaces: state.texturedSurfaces.includes(id)
        ? state.texturedSurfaces.filter((entry) => entry !== id)
        : [...state.texturedSurfaces, id],
    })),

  resetSurfaces: () => set({ surfaceColors: NO_SURFACE_COLORS, texturedSurfaces: [] }),

  addDecor: (decorId, position) => {
    const definition = useDecorCatalogStore.getState().byId.get(decorId)
    // A deleted item is known — its placements still render — but not placeable.
    if (!definition || !isPlaceable(definition)) return null
    const id = createId()
    set((state) => ({
      ...rememberEdit(state, null),
      decor: [
        ...state.decor,
        {
          id,
          decorId,
          name: nextName(state.decor, decorId, definition.name),
          position,
          rotationY: 0,
          scale: 1,
          visible: true,
          colors: defaultDecorColors(definition),
          lightIntensity: definition.emitsLight ? 1 : 0,
        },
      ],
      selectedDecorId: id,
      pendingDecorId: null,
    }))
    return id
  },

  removeDecor: (id) =>
    set((state) => ({
      ...rememberEdit(state, null),
      decor: state.decor.filter((item) => item.id !== id),
      selectedDecorId: state.selectedDecorId === id ? null : state.selectedDecorId,
    })),

  duplicateDecor: (id) => {
    const source = get().decor.find((item) => item.id === id)
    if (!source) return null
    const copyId = createId()
    set((state) => ({
      ...rememberEdit(state, null),
      decor: [
        ...state.decor,
        {
          ...source,
          id: copyId,
          name: `${source.name} copy`,
          // Offset so the copy is visibly separate rather than z-fighting.
          position: [source.position[0] + 0.8, source.position[1], source.position[2] + 0.8],
        },
      ],
      selectedDecorId: copyId,
    }))
    return copyId
  },

  toggleDecorVisibility: (id) =>
    set((state) => ({
      ...rememberEdit(state, null),
      decor: state.decor.map((item) =>
        item.id === id ? { ...item, visible: !item.visible } : item,
      ),
    })),

  selectDecor: (selectedDecorId) => set({ selectedDecorId }),

  updateDecor: (id, patch) =>
    set((state) => {
      // A locked item is one somebody has finished with. It still renders and
      // can still be selected, recoloured and deleted — it just cannot be
      // moved by any path, which is the point of the lock.
      const target = state.decor.find((item) => item.id === id)
      if (target?.locked === true && ('position' in patch || 'rotationY' in patch || 'scale' in patch)) {
        return {}
      }
      return {
        ...rememberEdit(state, `move:${id}`),
        decor: state.decor.map((item) => (item.id === id ? { ...item, ...patch } : item)),
      }
    }),

  setDecorColor: (id, slot, hex) =>
    set((state) => ({
      ...rememberEdit(state, `colour:${id}:${slot}`),
      decor: state.decor.map((item) =>
        item.id === id ? { ...item, colors: { ...item.colors, [slot]: hex } as DecorColors } : item,
      ),
    })),

  setDecorLight: (id, intensity) =>
    set((state) => ({
      ...rememberEdit(state, `light:${id}`),
      decor: state.decor.map((item) =>
        item.id === id ? { ...item, lightIntensity: intensity } : item,
      ),
    })),

  // Switching preset palette drops surface colours picked from the old one,
  // which would otherwise linger as swatches no longer offered anywhere.
  setActiveTheme: (activeThemeId) => set({ activeThemeId, surfaceColors: NO_SURFACE_COLORS }),

  hydrate: ({ moodBoard, activeThemeId, surfaceColors, texturedSurfaces, decor }) =>
    set((state) => {
      // The outgoing texture owns a GPU allocation the new scene will not use.
      state.moodBoard.texture?.dispose()
      return {
        moodBoard: moodBoard
          ? {
              status: 'ready',
              id: moodBoard.id,
              fileName: moodBoard.fileName,
              pageCount: moodBoard.pageCount,
              swatches: moodBoard.swatches,
              texture: moodBoard.texture,
              preview: moodBoard.preview,
              // Recomputed on the client rather than stored: the catalogue's
              // keywords can change between saves.
              suggestedDecorIds: [],
              error: null,
              usingFallbackPalette: false,
            }
          : EMPTY_MOOD_BOARD,
        activeThemeId,
        surfaceColors,
        texturedSurfaces,
        decor,
        selectedDecorId: null,
        selectedSurfaceId: null,
        pendingDecorId: null,
        lastDecorateSnapshot: null,
      }
    }),

  resetAll: () =>
    set((state) => {
      state.moodBoard.texture?.dispose()
      return {
        moodBoard: EMPTY_MOOD_BOARD,
        activeThemeId: DEFAULT_THEME_ID,
        surfaceColors: NO_SURFACE_COLORS,
        texturedSurfaces: [],
        selectedSurfaceId: null,
        decor: [],
        selectedDecorId: null,
        pendingDecorId: null,
        gizmoMode: 'translate' as GizmoMode,
        lastDecorateSnapshot: null,
      }
    }),

  setPendingDecor: (pendingDecorId) => set({ pendingDecorId }),
  setGizmoMode: (gizmoMode) => set({ gizmoMode }),

  undoEdit: () =>
    set((state) => {
      const previous = state.decorPast[state.decorPast.length - 1]
      if (!previous) return {}
      const decorPast = state.decorPast.slice(0, -1)
      return {
        ...previous,
        texturedSurfaces: [...previous.texturedSurfaces],
        decorPast,
        decorFuture: [arrangementOf(state), ...state.decorFuture].slice(0, EDIT_HISTORY),
        canUndoEdit: decorPast.length > 0,
        canRedoEdit: true,
        editKey: null,
        // The piece that was selected may no longer be there.
        selectedDecorId: previous.decor.some((item) => item.id === state.selectedDecorId)
          ? state.selectedDecorId
          : null,
      }
    }),

  redoEdit: () =>
    set((state) => {
      const next = state.decorFuture[0]
      if (!next) return {}
      const decorFuture = state.decorFuture.slice(1)
      return {
        ...next,
        texturedSurfaces: [...next.texturedSurfaces],
        decorPast: [...state.decorPast, arrangementOf(state)].slice(-EDIT_HISTORY),
        decorFuture,
        canUndoEdit: true,
        canRedoEdit: decorFuture.length > 0,
        editKey: null,
        selectedDecorId: next.decor.some((item) => item.id === state.selectedDecorId)
          ? state.selectedDecorId
          : null,
      }
    }),

  commitDecorEdit: () => set({ editKey: null }),
  setDraggingDecor: (draggingDecor) => set({ draggingDecor }),
  // Empty to empty is not a change. A drag that catches nothing still calls
  // this sixty times a second, and each fresh `[]` would be a new store value
  // and a re-render of the guide layer for nothing.
  setSnapGuides: (snapGuides) =>
    set((state) => (state.snapGuides.length === 0 && snapGuides.length === 0 ? state : { snapGuides })),
  clearDecor: () => set({ decor: [], selectedDecorId: null }),

  // One set() so decor and surfaces change together: dirty tracking compares
  // slice references, and two updates would flag the project dirty twice for
  // one edit and briefly show a recoloured room still holding the old items.
  applyPlan: (items, surfaces, mode) =>
    set((state) => ({
      ...rememberEdit(state, 'decorate'),
      lastDecorateSnapshot: state.lastDecorateSnapshot ?? {
        decor: state.decor,
        surfaceColors: state.surfaceColors,
        texturedSurfaces: [...state.texturedSurfaces],
      },
      decor:
        mode === 'replace'
          ? [...items]
          : [...state.decor.filter((item) => !item.aiPlaced), ...items],
      surfaceColors: surfaces.colors,
      texturedSurfaces: [...surfaces.textured],
      selectedDecorId: null,
      selectedSurfaceId: null,
    })),

  undoDecorate: () =>
    set((state) => {
      const snapshot = state.lastDecorateSnapshot
      if (!snapshot) return {}
      return {
        decor: snapshot.decor,
        surfaceColors: snapshot.surfaceColors,
        texturedSurfaces: snapshot.texturedSurfaces,
        lastDecorateSnapshot: null,
        selectedDecorId: null,
        selectedSurfaceId: null,
      }
    }),

  clearAiDecor: () =>
    set((state) => ({
      decor: state.decor.filter((item) => !item.aiPlaced),
      selectedDecorId:
        state.decor.find((item) => item.id === state.selectedDecorId)?.aiPlaced
          ? null
          : state.selectedDecorId,
    })),
}))

/**
 * The palette the whole UI paints from.
 *
 * A loaded mood board replaces the presets outright — that is the point of
 * uploading one. Before that, the chosen wedding theme supplies the swatches,
 * so the theming controls are never empty.
 */
export function selectPalette(state: VenueStore): readonly Swatch[] {
  if (state.moodBoard.status === 'ready' && state.moodBoard.swatches.length > 0) {
    return state.moodBoard.swatches
  }
  return getTheme(state.activeThemeId)?.swatches ?? FALLBACK_PALETTE
}

/** True while the presets are driving the palette rather than a mood board. */
export function selectUsingPresetTheme(state: VenueStore): boolean {
  return !(state.moodBoard.status === 'ready' && state.moodBoard.swatches.length > 0)
}
