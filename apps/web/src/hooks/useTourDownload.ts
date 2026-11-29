import { useCallback, useRef, useState } from 'react'
import { useStore } from '../store/useStore'
import { useVenueStore } from '../store/useVenueStore'
import { useDecorCatalogStore } from '../store/useDecorCatalogStore'
import { planBounds } from '../utils/wallGeometry'
import { prefersReducedMotion } from '../utils/motion'
import { api } from '../api/client'
import { buildPlanGeometry, type PlanGeometry } from '../utils/tour/geometry'
import { deriveSemantics, mergeSemantics, planHashOf } from '../utils/tour/semantics'
import { buildTourSpec } from '../utils/tour/director'
import type { Obstacle } from '../utils/tour/path'
import { browserTourRenderer } from '../utils/tour/renderTour'
import { tourStage } from '../utils/tour/stage'

/**
 * Making the file, and saying how far along it is.
 *
 * The scene is read once, at the start, and the spec built from that reading;
 * anything the user moves while the render runs changes the editor and not the
 * film. Which is the honest behaviour — a video of a room that rearranged
 * itself halfway through is not a video of anything.
 */

export type TourPhase = 'idle' | 'preparing' | 'rendering' | 'done' | 'error'

export interface TourDownload {
  readonly phase: TourPhase
  /** 0 to 1 while rendering. */
  readonly progress: number
  /** Seconds left, once there is enough history to guess. Null before then. */
  readonly eta: number | null
  readonly error: string | null
  /** Set when the browser could not make an MP4 and the user got a WebM. */
  readonly notice: string | null
  /** True while the render is held because the tab is in the background. */
  readonly waiting: boolean
  readonly start: () => void
  readonly cancel: () => void
}

/** Turns a project name into something a file system will take. */
export function tourFileName(projectName: string | null, now = new Date()): string {
  const slug = (projectName ?? 'venue')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'venue'
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('')
  return `${slug}-tour-${stamp}`
}

function save(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  document.body.append(link)
  link.click()
  link.remove()
  // Revoked late: Safari has not finished reading the blob when click returns.
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}

/**
 * Asks the server what the rooms are called, and shrugs if it cannot say.
 *
 * Every failure is the same failure here — no project, no network, a model that
 * timed out, an answer full of ids the plan does not have — and the response to
 * all of them is the geometric answer the browser already worked out. A
 * download must never fail, or even wait long, because a naming service was
 * having a bad afternoon.
 */
async function nameTheRooms(
  projectId: string | null,
  geometry: PlanGeometry,
  furnitureByRoom: Map<string, string[]>,
): Promise<ReturnType<typeof deriveSemantics>> {
  const fallback = deriveSemantics(geometry)
  if (!projectId || geometry.rooms.length === 0) return fallback
  try {
    const answer = await api.venueAnalysis(projectId, {
      planHash: planHashOf(geometry),
      rooms: geometry.rooms.map((room) => ({
        id: room.id,
        centre: [room.centre.x, room.centre.y] as const,
        area: room.area,
        furniture: furnitureByRoom.get(room.id) ?? [],
      })),
      openings: geometry.openings.map((opening) => ({
        id: opening.id,
        rooms: opening.rooms,
        at: [opening.at.x, opening.at.y] as const,
        width: opening.width,
        exterior: opening.exterior,
      })),
    })
    return mergeSemantics(geometry, answer)
  } catch {
    return fallback
  }
}

export function useTourDownload(projectName: string | null, projectId: string | null): TourDownload {
  const [phase, setPhase] = useState<TourPhase>('idle')
  const [progress, setProgress] = useState(0)
  const [eta, setEta] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [waiting, setWaiting] = useState(false)
  const abort = useRef<AbortController | null>(null)

  const cancel = useCallback((): void => {
    abort.current?.abort()
    abort.current = null
    setPhase('idle')
    setProgress(0)
    setEta(null)
    setWaiting(false)
  }, [])

  const start = useCallback((): void => {
    const scene = tourStage()
    if (!scene) {
      setError('The room is not on screen yet.')
      setPhase('error')
      return
    }

    const wallPaths = useStore.getState().wallPaths
    const bounds = planBounds(wallPaths)
    const geometry = buildPlanGeometry(wallPaths, bounds)
    if (!bounds || geometry.rooms.length === 0) {
      setError('This plan has no rooms to walk through yet.')
      setPhase('error')
      return
    }

    // Furniture as circles, from the catalogue's own footprints — no model has
    // to be loaded to know how much room a table takes up. The names go up with
    // the plan so the server can tell a dining room from a corridor.
    const catalogue = useDecorCatalogStore.getState().byId
    const obstacles: Obstacle[] = []
    const furnitureByRoom = new Map<string, string[]>()
    for (const item of useVenueStore.getState().decor) {
      if (!item.visible) continue
      const definition = catalogue.get(item.decorId)
      if (!definition) continue
      const [width, depth] = definition.footprint
      const at = { x: item.position[0], y: -item.position[2] }
      obstacles.push({ at, radius: (Math.max(width, depth) / 2) * item.scale })
      const room = geometry.roomAt(at)
      if (!room) continue
      const seen = furnitureByRoom.get(room) ?? []
      if (!seen.includes(definition.name)) furnitureByRoom.set(room, [...seen, definition.name])
    }

    setPhase('preparing')
    setError(null)
    setNotice(null)
    setProgress(0)
    setEta(null)

    const controller = new AbortController()
    abort.current = controller
    const began = performance.now()

    void nameTheRooms(projectId, geometry, furnitureByRoom)
      .then((semantics) => {
        if (controller.signal.aborted) throw new DOMException('Cancelled', 'AbortError')
        const spec = buildTourSpec({
          geometry,
          bounds,
          semantics,
          obstacles,
          reducedMotion: prefersReducedMotion(),
        })
        setPhase('rendering')
        return browserTourRenderer.renderTour({
          spec,
          scene,
          signal: controller.signal,
          onProgress: ({ frame, total, waitingForTab }) => {
            setWaiting(waitingForTab)
            setProgress(frame / total)
            const spent = (performance.now() - began) / 1000
            // Only once there is enough to extrapolate from; a guess off the
            // first few frames is noise dressed as information.
            if (frame > total * 0.04) setEta(Math.max(0, (spent / frame) * (total - frame)))
          },
        })
      })
      .then((result) => {
        if (controller.signal.aborted) return
        save(result.blob, `${tourFileName(projectName)}.${result.extension}`)
        if (result.fellBack) {
          setNotice('This browser cannot make an MP4, so the tour was saved as a WebM.')
        }
        setWaiting(false)
        setPhase('done')
        window.setTimeout(() => setPhase((current) => (current === 'done' ? 'idle' : current)), 4000)
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted || (cause instanceof Error && cause.name === 'AbortError')) return
        setError(cause instanceof Error ? cause.message : 'The tour could not be rendered.')
        setPhase('error')
      })
      .finally(() => {
        abort.current = null
      })
  }, [projectName, projectId])

  return { phase, progress, eta, error, notice, waiting, start, cancel }
}
