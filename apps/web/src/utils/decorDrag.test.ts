import { describe, expect, it } from 'vitest'
import type { DecorDefinition, PlacedDecor } from '../types/venue'
import { dragPlaneY, DRAG_DEAD_ZONE_PX, isDrag, isPinned } from './decorDrag'

const item = (y: number, locked?: boolean): PlacedDecor =>
  ({ id: 'a', decorId: 'd', name: 'A', position: [1, y, 2], rotationY: 0, scale: 1,
     visible: true, colors: {}, lightIntensity: 0, ...(locked === undefined ? {} : { locked }) }) as unknown as PlacedDecor

const mounted = (mount: DecorDefinition['mount']): DecorDefinition => ({ mount }) as DecorDefinition

describe('the height a drag slides at', () => {
  it('keeps a floor piece on the floor', () => {
    expect(dragPlaneY(item(0), mounted('floor'))).toBe(0)
    // Even one that somehow sits above it: the floor is where it belongs.
    expect(dragPlaneY(item(1.4), mounted('floor'))).toBe(0)
  })

  it('keeps a ceiling piece at its own height', () => {
    expect(dragPlaneY(item(2.6), mounted('ceiling'))).toBe(2.6)
  })

  it('keeps a wall piece at the height it was hung', () => {
    expect(dragPlaneY(item(1.8), mounted('wall'))).toBe(1.8)
  })

  it('treats an unknown piece as standing on the floor', () => {
    expect(dragPlaneY(item(3), undefined)).toBe(0)
  })
})

describe('the dead zone', () => {
  it('does not call a click a drag', () => {
    expect(isDrag(100, 100, 101, 101)).toBe(false)
  })

  it('calls a real movement a drag', () => {
    expect(isDrag(100, 100, 100 + DRAG_DEAD_ZONE_PX, 100)).toBe(true)
    expect(isDrag(100, 100, 140, 160)).toBe(true)
  })
})

describe('locking', () => {
  it('pins an item that says so, and nothing else', () => {
    expect(isPinned(item(0, true))).toBe(true)
    expect(isPinned(item(0, false))).toBe(false)
    // Absent on every scene saved before locks existed.
    expect(isPinned(item(0))).toBe(false)
    expect(isPinned(null)).toBe(false)
  })
})
