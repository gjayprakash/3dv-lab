import type { SceneDocument } from '@venue/shared'
import { SCENE_DOCUMENT_VERSION } from '@venue/shared'
import { api } from '../api/client'
import { useStore } from '../store/useStore'
import { useVenueStore } from '../store/useVenueStore'
import { textureFromDataUrl } from './moodBoard'

/**
 * Converts between the live stores and the persisted `SceneDocument`.
 *
 * The document holds derived data only — parsed wall paths and, for the mood
 * board, a library id. Source PDFs live in the libraries, not here, so
 * reopening a project needs no re-parsing.
 */

/** Reads the current studio state into a saveable document. */
export function buildSceneDocument(): SceneDocument {
  const plan = useStore.getState()
  const venue = useVenueStore.getState()
  const board = venue.moodBoard

  return {
    version: SCENE_DOCUMENT_VERSION,
    plan: {
      // A label and a picker selection only — the geometry below is this
      // project's own copy, deliberately not re-read from the library.
      floorPlanId: plan.floorPlanId,
      fileName: plan.planFileName,
      fitSize: plan.planFitSize,
      // Cloned into plain arrays: the store holds readonly views, and these go
      // straight to JSON.stringify.
      wallPaths: plan.wallPaths.map((path) => ({
        id: path.id,
        height: path.height,
        closed: path.closed,
        points: path.points.map((point) => ({ x: point.x, y: point.y })),
        ...(path.openings ? { openings: path.openings.map((opening) => ({ ...opening })) } : {}),
      })),
    },
    // A reference, not a copy: the board itself lives in the user's library.
    moodBoardId: board.status === 'ready' ? board.id : null,
    theme: { activeThemeId: venue.activeThemeId },
    surfaces: {
      colors: { ...venue.surfaceColors },
      textured: [...venue.texturedSurfaces],
    },
    decor: venue.decor.map((item) => ({
      ...item,
      position: [...item.position] as [number, number, number],
      colors: { ...item.colors },
    })),
  }
}

/** Loads a saved document into the studio, replacing whatever is open. */
export async function applySceneDocument(scene: SceneDocument): Promise<void> {
  // Version 2 references the library; version 1 embedded the board inline, and
  // those projects still open with their palette rather than losing it.
  let board: {
    id: string | null
    fileName: string | null
    swatches: { hex: string; weight: number }[]
    preview: string | null
    pageCount: number
    texture: Awaited<ReturnType<typeof textureFromDataUrl>>
  } | null = null

  if (scene.moodBoardId) {
    try {
      const detail = await api.getMoodBoard(scene.moodBoardId)
      board = {
        id: detail.id,
        fileName: detail.fileName,
        swatches: detail.swatches.map((swatch) => ({ ...swatch })),
        preview: detail.preview,
        pageCount: detail.pageCount,
        texture: await textureFromDataUrl(detail.preview),
      }
    } catch {
      // The board was deleted from the library since this project was saved.
      // Falling back to the built-in themes beats refusing to open the venue.
      board = null
    }
  } else if (scene.legacyMoodBoard) {
    const legacy = scene.legacyMoodBoard
    board = {
      id: null,
      fileName: legacy.fileName,
      swatches: legacy.swatches.map((swatch) => ({ ...swatch })),
      preview: legacy.preview,
      pageCount: legacy.pageCount,
      texture: legacy.preview ? await textureFromDataUrl(legacy.preview) : null,
    }
  }

  useStore.getState().loadPlan({
    id: scene.plan.floorPlanId ?? null,
    fileName: scene.plan.fileName,
    fitSize: scene.plan.fitSize,
    wallPaths: scene.plan.wallPaths.map((path) => ({
      id: path.id,
      height: path.height,
      closed: path.closed,
      points: path.points.map((point) => ({ x: point.x, y: point.y })),
      ...(path.openings ? { openings: path.openings.map((opening) => ({ ...opening })) } : {}),
    })),
  })

  useVenueStore.getState().hydrate({
    moodBoard: board,
    activeThemeId: scene.theme.activeThemeId,
    surfaceColors: { ...scene.surfaces.colors },
    texturedSurfaces: [...scene.surfaces.textured],
    decor: scene.decor.map((item) => ({
      ...item,
      position: [...item.position] as [number, number, number],
      colors: { ...item.colors },
    })),
  })
}

/** Clears the studio, for opening a brand-new project. */
export function resetStudio(): void {
  useStore.getState().clearPlan()
  useVenueStore.getState().resetAll()
}
