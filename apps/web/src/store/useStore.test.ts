import { beforeEach, describe, expect, it } from 'vitest'
import type { WallPath } from '@venue/shared'
import { useStore } from './useStore'

const PLAN: WallPath[] = [
  { id: 'wall-0', points: [{ x: -5, y: -5 }, { x: 5, y: -5 }], height: 2.8, closed: false },
  { id: 'wall-1', points: [{ x: 5, y: -5 }, { x: 5, y: 5 }, { x: -5, y: 5 }], height: 2.8, closed: false },
]

const load = (): void => {
  useStore.getState().loadPlan({ fileName: 'test.pdf', fitSize: 20, wallPaths: PLAN.map((p) => ({ ...p })) })
}

beforeEach(load)

describe('editing the plan', () => {
  it('adds a wall at the plan’s own height and gives it a free id', () => {
    const id = useStore.getState().addWall([{ x: 0, y: -5 }, { x: 0, y: 5 }])
    const added = useStore.getState().wallPaths.find((path) => path.id === id)
    expect(added?.height).toBe(2.8)
    expect(added?.closed).toBe(false)
    expect(useStore.getState().wallPaths).toHaveLength(3)
  })

  it('moves a wall without touching the others', () => {
    useStore.getState().updateWallPoints('wall-0', [{ x: -5, y: -4 }, { x: 5, y: -4 }])
    const [moved, untouched] = useStore.getState().wallPaths
    expect(moved?.points[0]?.y).toBe(-4)
    expect(untouched).toEqual(PLAN[1])
  })

  it('deletes a wall, and ignores an id it does not have', () => {
    useStore.getState().deleteWall('wall-0')
    expect(useStore.getState().wallPaths.map((path) => path.id)).toEqual(['wall-1'])
    const before = useStore.getState().wallPaths
    useStore.getState().deleteWall('nope')
    expect(useStore.getState().wallPaths).toBe(before)
  })

  it('splits a wall at a point, which both halves keep', () => {
    useStore.getState().splitWall('wall-1', 1)
    const paths = useStore.getState().wallPaths
    expect(paths).toHaveLength(3)
    const head = paths.find((path) => path.id === 'wall-1')
    const tail = paths[2]
    expect(head?.points).toHaveLength(2)
    expect(tail?.points).toHaveLength(2)
    // They still meet at the corner they were split on.
    expect(head?.points[1]).toEqual(tail?.points[0])
  })

  it('refuses to split at an end, which would leave a wall of one point', () => {
    const before = useStore.getState().wallPaths
    useStore.getState().splitWall('wall-1', 0)
    useStore.getState().splitWall('wall-1', 2)
    expect(useStore.getState().wallPaths).toBe(before)
  })

  it('adds an opening with the default width for its kind', () => {
    useStore.getState().addOpening('wall-0', { kind: 'door', t: 0.5 })
    expect(useStore.getState().wallPaths[0]?.openings).toEqual([{ kind: 'door', t: 0.5, width: 0.9 }])
  })

  it('updates and then deletes an opening, leaving no empty key behind', () => {
    useStore.getState().addOpening('wall-0', { kind: 'door', t: 0.5 })
    useStore.getState().updateOpening('wall-0', 0, { width: 1.4, height: 2.2 })
    expect(useStore.getState().wallPaths[0]?.openings?.[0]).toEqual({
      kind: 'door', t: 0.5, width: 1.4, height: 2.2,
    })
    useStore.getState().deleteOpening('wall-0', 0)
    // Absent, not an empty array: a scene with no openings serialises as one.
    expect('openings' in (useStore.getState().wallPaths[0] as object)).toBe(false)
  })

  it('carries an opening to whichever half of a split wall it lands on', () => {
    // Two thirds along a two-segment wall, so it belongs to the second half.
    useStore.getState().addOpening('wall-1', { kind: 'door', t: 0.75 })
    useStore.getState().splitWall('wall-1', 1)
    const paths = useStore.getState().wallPaths
    expect(paths.find((path) => path.id === 'wall-1')?.openings).toBeUndefined()
    expect(paths[2]?.openings?.[0]?.t).toBeCloseTo(0.5, 6)
  })

  it('adds a room as one closed path with a doorway', () => {
    const id = useStore.getState().addRoom({ x: 0, y: 0, width: 4, depth: 3 })
    const room = useStore.getState().wallPaths.find((path) => path.id === id)
    expect(room?.closed).toBe(true)
    expect(room?.points).toHaveLength(4)
    expect(room?.openings?.[0]?.kind).toBe('door')
    // Inside the path, so it actually cuts — not a legacy end marker.
    const t = room?.openings?.[0]?.t ?? 0
    expect(t).toBeGreaterThan(0)
    expect(t).toBeLessThan(1)
  })

  it('makes a room without a doorway when asked', () => {
    const id = useStore.getState().addRoom({ x: 0, y: 0, width: 4, depth: 3 }, { doorway: null })
    expect(useStore.getState().wallPaths.find((path) => path.id === id)?.openings).toBeUndefined()
  })
})

describe('undo and redo', () => {
  it('starts with nothing to undo', () => {
    expect(useStore.getState().canUndo).toBe(false)
    expect(useStore.getState().canRedo).toBe(false)
  })

  it('takes back one edit and puts it back', () => {
    useStore.getState().deleteWall('wall-0')
    expect(useStore.getState().canUndo).toBe(true)
    useStore.getState().undo()
    expect(useStore.getState().wallPaths.map((path) => path.id)).toEqual(['wall-0', 'wall-1'])
    expect(useStore.getState().canRedo).toBe(true)
    useStore.getState().redo()
    expect(useStore.getState().wallPaths.map((path) => path.id)).toEqual(['wall-1'])
  })

  it('folds a drag into one entry', () => {
    // Forty pointer moves of the same wall, as a drag produces.
    for (let i = 1; i <= 40; i++) {
      useStore.getState().updateWallPoints('wall-0', [{ x: -5, y: -5 + i * 0.01 }, { x: 5, y: -5 }])
    }
    expect(useStore.getState().past).toHaveLength(1)
    useStore.getState().undo()
    expect(useStore.getState().wallPaths[0]?.points[0]?.y).toBe(-5)
  })

  it('starts a new entry once the drag is let go', () => {
    useStore.getState().updateWallPoints('wall-0', [{ x: -5, y: -4 }, { x: 5, y: -4 }])
    useStore.getState().commitEdit()
    useStore.getState().updateWallPoints('wall-0', [{ x: -5, y: -3 }, { x: 5, y: -3 }])
    expect(useStore.getState().past).toHaveLength(2)
  })

  it('keeps dragging two different walls apart', () => {
    useStore.getState().updateWallPoints('wall-0', [{ x: -5, y: -4 }, { x: 5, y: -4 }])
    useStore.getState().updateWallPoints('wall-1', [{ x: 4, y: -5 }, { x: 4, y: 5 }, { x: -5, y: 5 }])
    expect(useStore.getState().past).toHaveLength(2)
  })

  it('drops the oldest once the stack is full', () => {
    for (let i = 0; i < 60; i++) {
      useStore.getState().addWall([{ x: i, y: 0 }, { x: i, y: 1 }])
    }
    expect(useStore.getState().past).toHaveLength(50)
  })

  it('forgets the future once a new edit is made', () => {
    useStore.getState().deleteWall('wall-0')
    useStore.getState().undo()
    expect(useStore.getState().canRedo).toBe(true)
    useStore.getState().deleteWall('wall-1')
    expect(useStore.getState().canRedo).toBe(false)
  })

  it('does not survive loading a plan', () => {
    useStore.getState().deleteWall('wall-0')
    expect(useStore.getState().canUndo).toBe(true)
    load()
    expect(useStore.getState().canUndo).toBe(false)
    expect(useStore.getState().past).toHaveLength(0)
  })
})

describe('the walkthrough, as one editing session', () => {
  it('costs exactly one undo per action the user took', () => {
    // Draw a partition, cut a doorway in it, drag one end, add a room — the
    // four things the editor's walkthrough does. Four actions, four undos.
    const id = useStore.getState().addWall([{ x: 0, y: -5 }, { x: 0, y: 5 }])
    useStore.getState().addOpening(id, { kind: 'door', t: 0.5 })

    // A drag is many pointer moves and must still be one.
    for (let step = 1; step <= 25; step++) {
      useStore.getState().updateWallPoints(id, [{ x: step * 0.04, y: -5 }, { x: 0, y: 5 }])
    }
    useStore.getState().commitEdit()

    useStore.getState().addRoom({ x: 6, y: 0, width: 4, depth: 3 })

    expect(useStore.getState().past).toHaveLength(4)
    expect(useStore.getState().wallPaths).toHaveLength(4)

    for (let undo = 0; undo < 4; undo++) useStore.getState().undo()
    expect(useStore.getState().wallPaths.map((path) => path.id)).toEqual(['wall-0', 'wall-1'])
    expect(useStore.getState().canUndo).toBe(false)

    useStore.getState().redo()
    useStore.getState().redo()
    expect(useStore.getState().wallPaths).toHaveLength(3)
    expect(useStore.getState().wallPaths[2]?.openings?.[0]?.kind).toBe('door')
    // The drag has not been redone yet, so the end is where it started.
    expect(useStore.getState().wallPaths[2]?.points[0]).toEqual({ x: 0, y: -5 })
  })
})
