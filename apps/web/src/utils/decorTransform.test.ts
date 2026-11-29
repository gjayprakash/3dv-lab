import { describe, expect, it } from 'vitest'
import { GIZMO_REACH_PX, MAX_SCALE, MIN_SCALE, cleanScale, dominantScale, fromDegrees, gizmoSizeFor, toDegrees } from './decorTransform'

describe('scale', () => {
  it('snaps to a twentieth', () => {
    expect(cleanScale(1.02)).toBe(1)
    expect(cleanScale(1.03)).toBe(1.05)
    expect(cleanScale(2.376)).toBe(2.4)
  })

  it('clamps to a size a room can hold', () => {
    expect(cleanScale(0.01)).toBe(MIN_SCALE)
    expect(cleanScale(99)).toBe(MAX_SCALE)
    expect(cleanScale(-3)).toBe(MIN_SCALE)
  })

  it('falls back to life size for a figure that is not one', () => {
    expect(cleanScale(Number.NaN)).toBe(1)
  })

  it('never returns a long binary fraction', () => {
    for (const value of [0.30000000000000004, 1.1500000000000001, 3.3000000000000003]) {
      expect(String(cleanScale(value)).length).toBeLessThanOrEqual(4)
    }
  })
})

describe('one figure from a three-axis handle', () => {
  it('takes the axis that moved furthest', () => {
    expect(dominantScale(1, 1, 1.6, 1)).toBe(1.6)
    expect(dominantScale(1, 0.5, 1, 1)).toBe(0.5)
  })

  it('stays put when nothing moved', () => {
    expect(dominantScale(1.25, 1.25, 1.25, 1.25)).toBe(1.25)
  })

  it('still clamps and snaps what it takes', () => {
    expect(dominantScale(1, 1, 88, 1)).toBe(MAX_SCALE)
    expect(dominantScale(1, 1.023, 1, 1)).toBe(1)
  })
})

describe('degrees, which is all a person should see', () => {
  it('converts a right angle', () => {
    expect(toDegrees(Math.PI / 2)).toBe(90)
    expect(fromDegrees(90)).toBeCloseTo(Math.PI / 2, 12)
  })

  it('never shows a negative turn', () => {
    expect(toDegrees(-Math.PI / 2)).toBe(270)
    expect(toDegrees(-0.001)).toBeGreaterThanOrEqual(0)
  })

  it('wraps past a full turn', () => {
    expect(toDegrees(Math.PI * 2 + Math.PI)).toBe(180)
  })

  it('does not drift when a figure is edited over and over', () => {
    // Type 47°, read it back, type it again — twenty times. The value a person
    // sees must be the value they typed, not 46.9999.
    let radians = fromDegrees(47)
    for (let round = 0; round < 20; round++) {
      radians = fromDegrees(toDegrees(radians))
    }
    expect(toDegrees(radians)).toBe(47)
  })
})

describe('sizing the gizmo in pixels', () => {
  it('reaches the asked-for number of pixels, whatever the viewport', () => {
    for (const height of [600, 800, 1080, 1440]) {
      // Re-derived from three.js: reach = 0.6 · 1.9 · size · H / 8.
      const reach = (0.6 * 1.9 * gizmoSizeFor(height) * height) / 8
      expect(reach).toBeCloseTo(GIZMO_REACH_PX, 6)
    }
  })

  it('is well under the 1.6 that put the arrows off the frame', () => {
    expect(gizmoSizeFor(800)).toBeLessThan(1)
    expect(gizmoSizeFor(800)).toBeGreaterThan(0.3)
  })

  it('shrinks as the window grows, so the handle stays the same size to the hand', () => {
    expect(gizmoSizeFor(1440)).toBeLessThan(gizmoSizeFor(800))
  })

  it('does not divide by a viewport that has not been measured', () => {
    expect(gizmoSizeFor(0)).toBe(1)
  })
})
