import { create } from 'zustand'
import type { OpeningKind, WallOpening } from '@venue/shared'
import { OPENING_WIDTH } from '../utils/wallGeometry'
import type { ParseResult, Point2D, ViewMode, WallPath } from '../types'

/**
 * The loaded plan.
 *
 * Only parsed geometry — the studio never holds the source PDF. Plans are
 * parsed once when they enter the user's library, and a venue is built from the
 * walls that came out. Re-fitting is therefore arithmetic on those points
 * rather than a re-parse, which is both exact and immediate.
 */
export interface AppState {
  readonly wallPaths: WallPath[]
  /** Library plan this venue was built from; null for a pre-library project. */
  readonly floorPlanId: string | null
  /** Upload name, for display. */
  readonly planFileName: string | null
  readonly planResult: ParseResult | null
  /** Metres for the plan's longest side. */
  readonly planFitSize: number
  readonly viewMode: ViewMode
  readonly isCrawling: boolean
  readonly tourPlaying: boolean
  /** Index of the shot on screen, for the UI readout. */
  readonly tourShotIndex: number

  setWallPaths: (paths: WallPath[]) => void

  // ---- editing the plan ---------------------------------------------------
  // Each operation is a pure function of the current paths that produces a new
  // array, and each pushes the paths it replaced onto the undo stack. They do
  // not validate: a wall may be drawn through a table, and saying so is
  // `plan/revalidate.ts`'s job and the editor's, not the store's.

  /** A new open path through the given points. Returns its id. */
  addWall: (points: readonly Point2D[], height?: number) => string
  /** Moves or reshapes a wall. */
  updateWallPoints: (id: string, points: readonly Point2D[]) => void
  deleteWall: (id: string) => void
  /**
   * Breaks one path in two at one of its points, which then belong to
   * different walls and move separately. The point itself is kept by both.
   */
  splitWall: (id: string, atPointIndex: number) => void
  /** The one thing 2D cannot show: how tall the wall is. */
  setWallHeight: (id: string, height: number) => void
  addOpening: (wallId: string, opening: { kind: OpeningKind; t: number; width?: number; height?: number }) => void
  updateOpening: (wallId: string, index: number, patch: Partial<WallOpening>) => void
  deleteOpening: (wallId: string, index: number) => void
  /** Four walls as one closed path, with an optional doorway in the south wall. */
  addRoom: (rect: { x: number; y: number; width: number; depth: number }, options?: { height?: number; doorway?: OpeningKind | null }) => string

  // ---- history ------------------------------------------------------------
  /** Snapshots of `wallPaths`, oldest first; never saved with the scene. */
  readonly past: WallPath[][]
  readonly future: WallPath[][]
  readonly canUndo: boolean
  readonly canRedo: boolean
  /**
   * What the last edit was, so a run of the same one folds into one entry.
   * Bookkeeping rather than something to read; `commitEdit` clears it.
   */
  readonly coalesceKey: string | null
  undo: () => void
  redo: () => void
  /**
   * Ends the current coalescing window.
   *
   * A drag calls `updateWallPoints` on every pointer move and one undo should
   * take back the whole drag, so consecutive moves of the same wall fold into
   * one history entry. Call this on pointer-up, or the next drag of the same
   * wall would fold into the last one.
   */
  commitEdit: () => void
  /** Loads a plan, from the library or from a saved project. */
  loadPlan: (plan: {
    id?: string | null
    fileName: string | null
    fitSize: number
    wallPaths: WallPath[]
    pageCount?: number
  }) => void
  /**
   * Uniformly rescales the loaded plan about the origin.
   *
   * Wall paths are already centred and in metres, so changing the plan's
   * longest side is pure arithmetic — exactly what re-parsing the PDF at a new
   * fit size would produce, without needing the PDF.
   */
  rescalePlan: (nextFitSize: number) => void
  clearPlan: () => void
  setViewMode: (mode: ViewMode) => void
  toggleCrawling: () => void
  setCrawling: (crawling: boolean) => void
  setTourPlaying: (playing: boolean) => void
  setTourShotIndex: (index: number) => void
  restartTour: () => void
}



/** Storey height for a wall drawn by hand, when the plan has none to copy. */
const NEW_WALL_HEIGHT = 2.8
/** How far back undo goes. Snapshots are small — a few hundred points. */
const HISTORY_LIMIT = 50

/** An id no path in the plan is using. */
function freshId(paths: readonly WallPath[], prefix: string): string {
  const taken = new Set(paths.map((path) => path.id))
  let n = paths.length
  let id = `${prefix}-${n}`
  while (taken.has(id)) id = `${prefix}-${++n}`
  return id
}

/** The height a new wall takes: the plan's own, so it meets what is there. */
function storeyHeight(paths: readonly WallPath[]): number {
  let height = 0
  for (const path of paths) height = Math.max(height, path.height)
  return height > 0 ? height : NEW_WALL_HEIGHT
}

type History = Pick<AppState, 'past' | 'future' | 'canUndo' | 'canRedo' | 'coalesceKey'>

const EMPTY_HISTORY: History = { past: [], future: [], canUndo: false, canRedo: false, coalesceKey: null }

/** A path without an `openings` key at all, so an emptied one serialises as it did before. */
function omitOpenings(path: WallPath): WallPath {
  if (!path.openings) return path
  const { openings: _dropped, ...rest } = path
  return rest
}

/**
 * Files the paths about to be replaced, unless this edit continues the last.
 *
 * `key` is null for an edit that always gets its own entry, and something
 * stable — `move:wall-3` — for one that should fold into a run of itself. A
 * drag emits a move per pointer event and must cost one undo, not forty.
 */
function remember(state: AppState, key: string | null): History {
  const continuing = key !== null && key === state.coalesceKey
  const past = continuing ? state.past : [...state.past, state.wallPaths].slice(-HISTORY_LIMIT)
  return { past, future: [], canUndo: past.length > 0, canRedo: false, coalesceKey: key }
}

/** New paths, with the sidebar's synthesised readout kept in step. */
function applyPaths(state: AppState, wallPaths: WallPath[]): Pick<AppState, 'wallPaths' | 'planResult'> {
  return {
    wallPaths,
    planResult: state.planResult
      ? { ...state.planResult, paths: wallPaths, size: measure(wallPaths) }
      : null,
  }
}

/** Rewrites one path in place, leaving the array alone when the id is unknown. */
function mapPath(paths: readonly WallPath[], id: string, change: (path: WallPath) => WallPath): WallPath[] | null {
  const index = paths.findIndex((path) => path.id === id)
  if (index === -1) return null
  const next = [...paths]
  next[index] = change(paths[index] as WallPath)
  return next
}

/** Plan extents in metres, for the sidebar readout. */
function measure(wallPaths: readonly WallPath[]): { width: number; depth: number } {
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const path of wallPaths) {
    for (const point of path.points) {
      if (point.x < minX) minX = point.x
      if (point.x > maxX) maxX = point.x
      if (point.y < minY) minY = point.y
      if (point.y > maxY) maxY = point.y
    }
  }
  if (!Number.isFinite(minX)) return { width: 0, depth: 0 }
  return { width: maxX - minX, depth: maxY - minY }
}

export const useStore = create<AppState>()((set, get) => ({
  wallPaths: [],
  floorPlanId: null,
  planFileName: null,
  planResult: null,
  planFitSize: 20,
  viewMode: 'orbit',
  isCrawling: false,
  tourPlaying: true,
  tourShotIndex: 0,
  past: [],
  future: [],
  canUndo: false,
  canRedo: false,
  coalesceKey: null,

  setWallPaths: (wallPaths) => set({ wallPaths }),

  // ---- editing the plan ---------------------------------------------------

  addWall: (points, height) => {
    const id = freshId(get().wallPaths, 'wall')
    set((state) => ({
      ...remember(state, null),
      ...applyPaths(state, [
        ...state.wallPaths,
        { id, points: points.map((point) => ({ ...point })), height: height ?? storeyHeight(state.wallPaths), closed: false },
      ]),
    }))
    return id
  },

  updateWallPoints: (id, points) =>
    set((state) => {
      const next = mapPath(state.wallPaths, id, (path) => ({ ...path, points: points.map((point) => ({ ...point })) }))
      if (!next) return {}
      return { ...remember(state, `move:${id}`), ...applyPaths(state, next) }
    }),

  setWallHeight: (id, height) =>
    set((state) => {
      const next = mapPath(state.wallPaths, id, (path) => ({ ...path, height }))
      if (!next) return {}
      return { ...remember(state, `height:${id}`), ...applyPaths(state, next) }
    }),

  deleteWall: (id) =>
    set((state) => {
      if (!state.wallPaths.some((path) => path.id === id)) return {}
      return { ...remember(state, null), ...applyPaths(state, state.wallPaths.filter((path) => path.id !== id)) }
    }),

  splitWall: (id, atPointIndex) =>
    set((state) => {
      const index = state.wallPaths.findIndex((path) => path.id === id)
      const path = state.wallPaths[index]
      // Splitting at an end would leave a path of one point, which is not a
      // wall; a closed path has no end to split at and must be opened first.
      if (!path || path.closed || atPointIndex <= 0 || atPointIndex >= path.points.length - 1) return {}

      // The point is shared: the two walls still meet where they used to.
      const head: WallPath = { ...path, points: path.points.slice(0, atPointIndex + 1).map((point) => ({ ...point })) }
      const tail: WallPath = {
        ...path,
        id: freshId(state.wallPaths, 'wall'),
        points: path.points.slice(atPointIndex).map((point) => ({ ...point })),
      }
      // Openings are placed along the whole path, so the split moves them: each
      // keeps the piece its span now falls in, rescaled to that piece.
      const cut = atPointIndex / (path.points.length - 1)
      const share = (opening: WallOpening, from: number, to: number): WallOpening | null => {
        if (opening.t < from || opening.t > to) return null
        return { ...opening, t: (opening.t - from) / (to - from) }
      }
      const kept = path.openings ?? []
      const headOpenings = kept.map((opening) => share(opening, 0, cut)).filter((o): o is WallOpening => o !== null)
      const tailOpenings = kept.map((opening) => share(opening, cut, 1)).filter((o): o is WallOpening => o !== null)

      const next = [...state.wallPaths]
      next.splice(
        index,
        1,
        headOpenings.length > 0 ? { ...head, openings: headOpenings } : omitOpenings(head),
        tailOpenings.length > 0 ? { ...tail, openings: tailOpenings } : omitOpenings(tail),
      )
      return { ...remember(state, null), ...applyPaths(state, next) }
    }),

  addOpening: (wallId, opening) =>
    set((state) => {
      const next = mapPath(state.wallPaths, wallId, (path) => ({
        ...path,
        openings: [
          ...(path.openings ?? []),
          {
            kind: opening.kind,
            t: opening.t,
            width: opening.width ?? OPENING_WIDTH[opening.kind],
            ...(opening.height === undefined ? {} : { height: opening.height }),
          },
        ],
      }))
      if (!next) return {}
      return { ...remember(state, null), ...applyPaths(state, next) }
    }),

  updateOpening: (wallId, index, patch) =>
    set((state) => {
      const next = mapPath(state.wallPaths, wallId, (path) => {
        const openings = path.openings ?? []
        if (index < 0 || index >= openings.length) return path
        const updated = [...openings]
        updated[index] = { ...(openings[index] as WallOpening), ...patch }
        return { ...path, openings: updated }
      })
      if (!next) return {}
      return { ...remember(state, `opening:${wallId}:${index}`), ...applyPaths(state, next) }
    }),

  deleteOpening: (wallId, index) =>
    set((state) => {
      const next = mapPath(state.wallPaths, wallId, (path) => {
        const openings = path.openings ?? []
        if (index < 0 || index >= openings.length) return path
        const left = openings.filter((_, at) => at !== index)
        return left.length > 0 ? { ...path, openings: left } : omitOpenings(path)
      })
      if (!next) return {}
      return { ...remember(state, null), ...applyPaths(state, next) }
    }),

  addRoom: ({ x, y, width, depth }, options) => {
    const id = freshId(get().wallPaths, 'room')
    set((state) => {
      const points: Point2D[] = [
        { x, y },
        { x: x + width, y },
        { x: x + width, y: y + depth },
        { x, y: y + depth },
      ]
      const kind = options?.doorway === undefined ? 'door' : options.doorway
      const perimeter = (width + depth) * 2
      const room: WallPath = {
        id,
        points,
        height: options?.height ?? storeyHeight(state.wallPaths),
        closed: true,
        // Centred on the first side, which is the one the rectangle starts at.
        ...(kind === null || perimeter <= 0
          ? {}
          : {
              openings: [
                { kind, t: Math.max(0, width / 2 - OPENING_WIDTH[kind] / 2) / perimeter, width: OPENING_WIDTH[kind] },
              ],
            }),
      }
      return { ...remember(state, null), ...applyPaths(state, [...state.wallPaths, room]) }
    })
    return id
  },

  // ---- history ------------------------------------------------------------

  undo: () =>
    set((state) => {
      const previous = state.past[state.past.length - 1]
      if (!previous) return {}
      const past = state.past.slice(0, -1)
      const future = [state.wallPaths, ...state.future].slice(0, HISTORY_LIMIT)
      return {
        ...applyPaths(state, previous),
        past,
        future,
        canUndo: past.length > 0,
        canRedo: true,
        coalesceKey: null,
      }
    }),

  redo: () =>
    set((state) => {
      const next = state.future[0]
      if (!next) return {}
      const future = state.future.slice(1)
      const past = [...state.past, state.wallPaths].slice(-HISTORY_LIMIT)
      return {
        ...applyPaths(state, next),
        past,
        future,
        canUndo: true,
        canRedo: future.length > 0,
        coalesceKey: null,
      }
    }),

  commitEdit: () => set({ coalesceKey: null }),

  loadPlan: ({ id = null, fileName, fitSize, wallPaths, pageCount = 1 }) =>
    set({
      // History belongs to an editing session, not to a plan: a project
      // reopened cannot be undone back to how it arrived a week ago.
      ...EMPTY_HISTORY,
      wallPaths,
      planFitSize: fitSize,
      floorPlanId: id,
      planFileName: fileName,
      // Synthesised so the sidebar shows the plan's stats without the PDF.
      planResult: { paths: wallPaths, pageCount, size: measure(wallPaths), scale: 0 },
    }),

  rescalePlan: (nextFitSize) =>
    set((state) => {
      const current = state.planFitSize
      if (current <= 0 || nextFitSize <= 0 || state.wallPaths.length === 0) {
        return { planFitSize: nextFitSize }
      }
      const factor = nextFitSize / current
      const wallPaths = state.wallPaths.map((path) => ({
        ...path,
        points: path.points.map((point) => ({ x: point.x * factor, y: point.y * factor })),
      }))
      return {
        wallPaths,
        planFitSize: nextFitSize,
        planResult: state.planResult
          ? { ...state.planResult, paths: wallPaths, size: measure(wallPaths) }
          : null,
      }
    }),

  clearPlan: () =>
    set({
      wallPaths: [],
      floorPlanId: null,
      planFileName: null,
      planResult: null,
      ...EMPTY_HISTORY,
    }),






  // Leaving first-person also leaves the crawl. Entering the tour restarts it
  // from the top and plays, which is what "cinematic view" is expected to do.
  //
  // Walking or touring also closes the plan editor — see `openPlanEditor` for
  // why the two cannot share a session. That half is done by the editor
  // watching the view mode, not here: this store must not import the UI one,
  // which already imports this one.
  setViewMode: (viewMode) =>
    set(
      viewMode === 'fps'
        ? { viewMode }
        : viewMode === 'cinematic'
          ? { viewMode, isCrawling: false, tourPlaying: true, tourShotIndex: 0 }
          : { viewMode, isCrawling: false },
    ),


  toggleCrawling: () => set((state) => ({ isCrawling: !state.isCrawling })),

  setCrawling: (isCrawling) => set({ isCrawling }),

  setTourPlaying: (tourPlaying) => set({ tourPlaying }),
  setTourShotIndex: (tourShotIndex) => set({ tourShotIndex }),
  restartTour: () => set({ tourShotIndex: 0, tourPlaying: true }),

}))
