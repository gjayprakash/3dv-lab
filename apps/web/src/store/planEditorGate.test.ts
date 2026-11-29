import { beforeEach, describe, expect, it } from 'vitest'
import { useStore } from './useStore'
import { useStudioUiStore } from './useStudioUiStore'

/**
 * Editing and walking must not share a session.
 *
 * Rapier samples a body's child geometry once, when it mounts, so every edit
 * replaces the venue's rigid body for the colliders to follow the walls.
 * Replacing the body a player is standing on, mid-step, drops them through the
 * floor. Orbit does not step the world at all, so the same rebuild there is
 * free and safe.
 */
beforeEach(() => {
  useStore.setState({ viewMode: 'orbit' })
  useStudioUiStore.setState({ planEditorOpen: false, selectedWalls: new Set() })
})

describe('the editor and Walk mode', () => {
  it('leaves Walk when the editor opens', () => {
    useStore.getState().setViewMode('fps')
    expect(useStore.getState().viewMode).toBe('fps')

    useStudioUiStore.getState().openPlanEditor()
    expect(useStore.getState().viewMode).toBe('orbit')
    expect(useStudioUiStore.getState().planEditorOpen).toBe(true)
  })

  it('leaves the tour too', () => {
    useStore.getState().setViewMode('cinematic')
    useStudioUiStore.getState().openPlanEditor()
    expect(useStore.getState().viewMode).toBe('orbit')
  })

  it('opens without disturbing a view that was already orbit', () => {
    useStudioUiStore.getState().openPlanEditor()
    expect(useStore.getState().viewMode).toBe('orbit')
    expect(useStudioUiStore.getState().planEditorOpen).toBe(true)
  })
})

describe('one selection, two views', () => {
  it('replaces the selection by default and adds with shift', () => {
    const ui = useStudioUiStore.getState()
    ui.toggleSelectedWall('wall-1', false)
    expect([...useStudioUiStore.getState().selectedWalls]).toEqual(['wall-1'])

    ui.toggleSelectedWall('wall-2', false)
    expect([...useStudioUiStore.getState().selectedWalls]).toEqual(['wall-2'])

    ui.toggleSelectedWall('wall-3', true)
    expect([...useStudioUiStore.getState().selectedWalls].sort()).toEqual(['wall-2', 'wall-3'])
  })

  it('shift-clicking a picked wall lets it go', () => {
    const ui = useStudioUiStore.getState()
    ui.setSelectedWalls(['wall-1', 'wall-2'])
    ui.toggleSelectedWall('wall-1', true)
    expect([...useStudioUiStore.getState().selectedWalls]).toEqual(['wall-2'])
  })
})
