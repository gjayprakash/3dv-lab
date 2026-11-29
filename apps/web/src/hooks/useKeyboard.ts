import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'
import type { MovementState } from '../types'
import { useStore } from '../store/useStore'

/** Physical key codes, so the bindings survive non-QWERTY layouts. */
const MOVEMENT_BINDINGS: Readonly<Record<string, keyof MovementState>> = {
  KeyW: 'forward',
  ArrowUp: 'forward',
  KeyS: 'backward',
  ArrowDown: 'backward',
  KeyA: 'left',
  ArrowLeft: 'left',
  KeyD: 'right',
  ArrowRight: 'right',
  ShiftLeft: 'sprint',
  ShiftRight: 'sprint',
  Space: 'jump',
}

const CRAWL_KEYS: ReadonlySet<string> = new Set(['KeyC', 'ControlLeft'])

function idleState(): MovementState {
  return { forward: false, backward: false, left: false, right: false, sprint: false, jump: false }
}

/**
 * Tracks WASD/arrow movement plus the crawl toggle.
 *
 * Movement is returned as a ref rather than state: it is sampled once per frame
 * by the player controller, and re-rendering the scene on every keystroke would
 * be pure waste. Crawling, by contrast, is shared with the UI, so it lives in
 * the store and is toggled here on key *down* (matching the on-screen button).
 *
 * Listeners live for as long as the hook is mounted, which is exactly the
 * lifetime of the first-person controller.
 */
export function useKeyboard(): RefObject<MovementState> {
  const movement = useRef<MovementState>(idleState())

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (CRAWL_KEYS.has(event.code)) {
        event.preventDefault()
        if (!event.repeat) useStore.getState().toggleCrawling()
        return
      }
      const action = MOVEMENT_BINDINGS[event.code]
      if (action) {
        event.preventDefault()
        movement.current[action] = true
      }
    }

    const onKeyUp = (event: KeyboardEvent): void => {
      const action = MOVEMENT_BINDINGS[event.code]
      if (action) movement.current[action] = false
    }

    // Keys held while the tab loses focus would otherwise stick down forever.
    const onBlur = (): void => {
      movement.current = idleState()
    }

    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
      movement.current = idleState()
    }
  }, [])

  return movement
}
