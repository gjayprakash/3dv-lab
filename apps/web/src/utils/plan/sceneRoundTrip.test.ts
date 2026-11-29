import { describe, expect, it } from 'vitest'
import type { WallPath } from '@venue/shared'
import { useStore } from '../../store/useStore'
import { useVenueStore } from '../../store/useVenueStore'
import { buildSceneDocument } from '../sceneDocument'

/**
 * A project that is opened and saved without being edited must come back out
 * byte for byte as it went in. Everything in this branch is new machinery
 * underneath an unchanged document; the day that stops being true, every saved
 * venue in the database is a migration.
 */

/** A plan of the shape the parser really produces: split walls, end markers. */
const SAVED: WallPath[] = [
  {
    id: 'wall-0',
    points: [{ x: -8, y: -5 }, { x: -0.6, y: -5 }],
    height: 2.8,
    closed: false,
    openings: [{ kind: 'entrance', t: 1, width: 1.2, label: 'Main entrance' }],
  },
  { id: 'wall-1', points: [{ x: 0.6, y: -5 }, { x: 8, y: -5 }], height: 2.8, closed: false },
  {
    id: 'wall-2',
    points: [{ x: 8, y: -5 }, { x: 8, y: 5 }, { x: -8, y: 5 }, { x: -8, y: -5 }],
    height: 2.8,
    closed: false,
  },
]

describe('a locked item', () => {
  it('survives a save and load, and an unlocked one gains no key', () => {
    useStore.getState().loadPlan({ fileName: null, fitSize: 20, wallPaths: SAVED.map((path) => ({ ...path })) })
    useVenueStore.setState({
      decor: [
        { id: 'a', decorId: 'round-table', name: 'Table', position: [1, 0, 2], rotationY: 0, scale: 1,
          visible: true, colors: { fabricColor: '#fff' }, lightIntensity: 0, locked: true },
        { id: 'b', decorId: 'round-table', name: 'Table 2', position: [3, 0, 2], rotationY: 0, scale: 1,
          visible: true, colors: { fabricColor: '#fff' }, lightIntensity: 0 },
      ] as never,
    })

    const saved = buildSceneDocument()
    expect(saved.decor[0]?.locked).toBe(true)
    // Absent rather than false, so a scene written before locks existed and one
    // written after are the same bytes for an item nobody pinned.
    expect('locked' in (saved.decor[1] as object)).toBe(false)

    // And it comes back the same way through JSON, which is how it is stored.
    const reloaded = JSON.parse(JSON.stringify(saved)) as typeof saved
    expect(reloaded.decor[0]?.locked).toBe(true)
    expect('locked' in (reloaded.decor[1] as object)).toBe(false)
  })
})

describe('a scene saved without edits', () => {
  it('serialises identically to what was loaded', () => {
    const load = (paths: readonly WallPath[]): void => {
      useStore.getState().loadPlan({
        id: 'plan-1',
        fileName: 'venue.pdf',
        fitSize: 20,
        wallPaths: paths.map((path) => ({ ...path })),
      })
    }

    load(SAVED)
    const first = buildSceneDocument()
    // Every field survives, openings and their labels included.
    expect(first.plan.wallPaths).toEqual(SAVED)

    // Byte-identical is a property of the document, not of the literal above:
    // `buildSceneDocument` writes its keys in its own order. So save, reopen
    // what was saved, and save again — which is what a user actually does.
    load(first.plan.wallPaths)
    expect(JSON.stringify(buildSceneDocument())).toBe(JSON.stringify(first))
  })

  it('still serialises identically after an edit is undone', () => {
    useStore.getState().loadPlan({
      id: 'plan-1',
      fileName: 'venue.pdf',
      fitSize: 20,
      wallPaths: SAVED.map((path) => ({ ...path })),
    })
    const before = JSON.stringify(buildSceneDocument().plan.wallPaths)

    useStore.getState().addWall([{ x: 0, y: -5 }, { x: 0, y: 5 }])
    useStore.getState().addOpening('wall-1', { kind: 'door', t: 0.4 })
    useStore.getState().undo()
    useStore.getState().undo()

    expect(JSON.stringify(buildSceneDocument().plan.wallPaths)).toBe(before)
  })

  it('writes the new opening height only when an opening has one', () => {
    useStore.getState().loadPlan({ fileName: null, fitSize: 20, wallPaths: SAVED.map((path) => ({ ...path })) })
    useStore.getState().addOpening('wall-1', { kind: 'door', t: 0.4 })
    const plain = buildSceneDocument().plan.wallPaths[1]?.openings?.[0]
    expect(plain).toEqual({ kind: 'door', t: 0.4, width: 0.9 })

    useStore.getState().updateOpening('wall-1', 0, { height: 2.4 })
    expect(buildSceneDocument().plan.wallPaths[1]?.openings?.[0]?.height).toBe(2.4)
  })
})
