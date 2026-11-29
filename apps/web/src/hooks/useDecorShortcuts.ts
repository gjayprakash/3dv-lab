import { useEffect } from 'react'
import { useStore } from '../store/useStore'
import { useStudioUiStore } from '../store/useStudioUiStore'
import { useVenueStore } from '../store/useVenueStore'
import { snapTurn } from '../utils/decorSnap'

/**
 * Keyboard for arranging in the viewport.
 *
 * `G`, `R` and `S` switch what the gizmo does — Blender's letters, because
 * anyone who has moved a thing in 3D already knows them. Arrows nudge, `[` and
 * `]` turn, and Cmd/Ctrl+Z takes back one edit.
 *
 * **Gated on not walking, and that matters.** Walk mode binds the arrows and
 * WASD for movement through `useKeyboard`, so `S` would switch the gizmo to
 * scale while the player walked backwards and an arrow would nudge a chair
 * from across the room. Only orbit gets these.
 *
 * The plan editor has its own Cmd+Z over its own history; while it is open
 * these stand down rather than both stacks answering one keystroke.
 */

/** A nudge, and a nudge with intent. Matches the gizmo's translation snap. */
const NUDGE_M = 0.05
const NUDGE_FAR_M = 0.5
/** A turn, matching what the snapping resolver steps to. */
const TURN = Math.PI / 12

export function useDecorShortcuts(): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null
      // Never while something is being typed into.
      if (target && (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable)) return
      if (useStudioUiStore.getState().planEditorOpen) return
      // Walk and the tour own the keyboard while they are running.
      if (useStore.getState().viewMode !== 'orbit') return

      const store = useVenueStore.getState()
      const id = store.selectedDecorId
      const item = store.decor.find((entry) => entry.id === id) ?? null

      if (event.metaKey || event.ctrlKey) {
        const key = event.key.toLowerCase()
        if (key === 'z') {
          event.preventDefault()
          if (event.shiftKey) store.redoEdit()
          else store.undoEdit()
          return
        }
        if (key === 'd' && id) {
          // The copy is offset by `duplicateDecor`, so it is visible rather
          // than hidden exactly behind the original.
          event.preventDefault()
          store.duplicateDecor(id)
        }
        return
      }
      if (event.altKey) return

      if (event.key === 'Escape') {
        store.selectDecor(null)
        return
      }
      if (!item || !id) return

      if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault()
        store.removeDecor(id)
        return
      }

      // Nudging, in the plan's own directions rather than the camera's: a
      // venue is laid out along its walls, and a nudge that depends on where
      // you happen to be standing cannot be repeated.
      const step = event.shiftKey ? NUDGE_FAR_M : NUDGE_M
      const nudge: Readonly<Record<string, readonly [number, number]>> = {
        ArrowLeft: [-step, 0],
        ArrowRight: [step, 0],
        ArrowUp: [0, -step],
        ArrowDown: [0, step],
      }
      const by = nudge[event.key]
      if (by) {
        event.preventDefault()
        store.updateDecor(id, {
          position: [item.position[0] + by[0], item.position[1], item.position[2] + by[1]],
        })
        store.commitDecorEdit()
        return
      }

      if (event.key === '[' || event.key === ']') {
        event.preventDefault()
        const way = event.key === ']' ? 1 : -1
        store.updateDecor(id, { rotationY: snapTurn(item.rotationY + TURN * way) })
        store.commitDecorEdit()
        return
      }

      const mode = { g: 'translate', r: 'rotate', s: 'scale' } as const
      const next = mode[event.key.toLowerCase() as keyof typeof mode]
      if (next) store.setGizmoMode(next)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}
