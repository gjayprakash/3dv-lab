import { describe, expect, it } from 'vitest'
import { clampFraction, fractionFromPointer, pairFor, pairLabels, stepFraction, valueText } from './compareSlider'

describe('clamping', () => {
  it('keeps the divider on the frame and treats nonsense as the middle', () => {
    expect(clampFraction(-0.2)).toBe(0)
    expect(clampFraction(1.7)).toBe(1)
    expect(clampFraction(0.37)).toBe(0.37)
    expect(clampFraction(Number.NaN)).toBe(0.5)
  })

  it('reads a pointer as a fraction of the frame, clamped at the edges', () => {
    const rect = { left: 100, width: 400 }
    expect(fractionFromPointer(300, rect)).toBe(0.5)
    expect(fractionFromPointer(50, rect)).toBe(0)
    expect(fractionFromPointer(900, rect)).toBe(1)
    expect(fractionFromPointer(300, { left: 0, width: 0 })).toBe(0.5)
  })
})

describe('keyboard', () => {
  it('moves two percent per arrow, ten with shift, and snaps to the edges', () => {
    expect(stepFraction(0.5, 'ArrowRight', false)).toBeCloseTo(0.52)
    expect(stepFraction(0.5, 'ArrowLeft', false)).toBeCloseTo(0.48)
    expect(stepFraction(0.5, 'ArrowRight', true)).toBeCloseTo(0.6)
    expect(stepFraction(0.5, 'ArrowLeft', true)).toBeCloseTo(0.4)
    expect(stepFraction(0.5, 'Home', false)).toBe(0)
    expect(stepFraction(0.5, 'End', false)).toBe(1)
  })

  it('never leaves the frame and ignores keys it does not own', () => {
    expect(stepFraction(0.99, 'ArrowRight', true)).toBe(1)
    expect(stepFraction(0.01, 'ArrowLeft', false)).toBe(0)
    expect(stepFraction(0.5, 'Enter', false)).toBeNull()
    expect(stepFraction(0.5, 'a', false)).toBeNull()
  })
})

describe('what is being compared', () => {
  it('names each pair and says the split in words', () => {
    expect(pairLabels('original-result')).toEqual(['Original', 'Dressed'])
    expect(pairLabels('cleaned-result')).toEqual(['Cleaned', 'Dressed'])
    expect(pairLabels('original-cleaned')).toEqual(['Original', 'Cleaned'])
    expect(valueText(0.48, pairLabels('original-result'))).toBe('48% Original · 52% Dressed')
    expect(valueText(1, pairLabels('original-cleaned'))).toBe('100% Original · 0% Cleaned')
  })

  it('picks the pair from what the canvas has', () => {
    expect(pairFor(true, 'original', false)).toBe('original-result')
    expect(pairFor(true, 'cleaned', true)).toBe('cleaned-result')
    // A base that says cleaned without a cleaned photo is still the original.
    expect(pairFor(true, 'cleaned', false)).toBe('original-result')
    expect(pairFor(false, 'original', true)).toBe('original-cleaned')
    expect(pairFor(false, 'original', false)).toBeNull()
  })
})
