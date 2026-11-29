import { describe, expect, it } from 'vitest'
import { asksForBlack, coloursNamed } from '@venue/shared'
import { refinePlan } from './refine'
import type { DecorationPlan } from '@venue/shared'

describe('coloursNamed', () => {
  it('reads the colours a note names, each once, in order', () => {
    expect(coloursNamed('make the venue white and black, lots of white')).toEqual([
      { name: 'white', hex: '#ffffff' },
      { name: 'black', hex: '#111111' },
    ])
  })

  it('reads two-word names before their halves', () => {
    expect(coloursNamed('Royal blue drapes with rose-gold frames').map((colour) => colour.name)).toEqual(['royal blue', 'rose gold'])
  })

  it('ignores words that only contain a colour', () => {
    expect(coloursNamed('a redwood arch, no goldfish')).toEqual([])
    expect(coloursNamed(undefined)).toEqual([])
  })
})

describe('asksForBlack', () => {
  it('is true for any named colour dark enough for the gate to replace', () => {
    expect(asksForBlack('black and white')).toBe(true)
    expect(asksForBlack('charcoal accents')).toBe(true)
    // Navy reads as black in the render; asking for it must keep it.
    expect(asksForBlack('navy and gold')).toBe(true)
    expect(asksForBlack('blush and gold')).toBe(false)
    expect(asksForBlack('')).toBe(false)
  })
})

describe('refinePlan and black', () => {
  const plan = (frame: string): DecorationPlan => ({
    styleName: 'x',
    rationale: 'y',
    focalWall: 'auto',
    surfaces: { floor: '#f6efe3', ceiling: '#f6efe3', walls: '#f6efe3', focalWall: '#7a1f2b', textureFocalWall: false },
    zones: [{ type: 'tableGrid', decorId: 'round-table', colors: { fabricColor: '#f6efe3', frameColor: frame, accentColor: '#7a1f2b' } }],
  })

  it('replaces black unless told the couple asked for it', () => {
    const base = plan('#c9a227')
    const model = plan('#111111')
    expect(refinePlan(base, model).zones[0]?.colors.frameColor).toBe('#9a7b2f')
    expect(refinePlan(base, model, { keepBlack: true }).zones[0]?.colors.frameColor).toBe('#111111')
  })
})
