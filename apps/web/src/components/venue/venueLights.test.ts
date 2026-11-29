import { describe, expect, it } from 'vitest'
import { litDecor } from './VenueScene'
import type { DecorDefinition, PlacedDecor } from '../../types/venue'

function definition(id: string, mount: DecorDefinition['mount']): DecorDefinition {
  return {
    id, name: id, category: 'lighting', mount, footprint: [0.5, 0.5], height: 1, baseScale: 1,
    emitsLight: true, keywords: [], slots: [], primitive: null, modelUrl: null,
    ownerId: null, archivedAt: null,
  } as unknown as DecorDefinition
}

function lamp(id: string, x: number, z: number, decorId = 'candelabra'): PlacedDecor {
  return {
    id, decorId, name: id, position: [x, 0, z], rotationY: 0, scale: 1, visible: true,
    colors: { fabricColor: '#fff', frameColor: '#fff', accentColor: '#fff' }, lightIntensity: 1,
  } as unknown as PlacedDecor
}

const BY_ID = new Map<string, DecorDefinition>([
  ['candelabra', definition('candelabra', 'floor')],
  ['chandelier', definition('chandelier', 'ceiling')],
])

describe('how many decor pieces carry a real light', () => {
  it('lets every fixture light when there are few of them', () => {
    const decor = [lamp('a', 0, 0), lamp('b', 5, 0), lamp('c', 10, 0)]
    expect(litDecor(decor, BY_ID).size).toBe(3)
  })

  it('caps the count, whatever the venue asks for', () => {
    // A dressed twelve-room venue asks for forty-four, and every one of them
    // costs every material in the scene a recompile and a per-fragment term.
    const decor = Array.from({ length: 44 }, (_, index) => lamp(`l${index}`, index * 2, 0))
    expect(litDecor(decor, BY_ID).size).toBe(8)
  })

  it('lights the ceiling fixtures first', () => {
    const decor = [
      ...Array.from({ length: 20 }, (_, index) => lamp(`f${index}`, index, 0)),
      lamp('hang', 3, 3, 'chandelier'),
    ]
    expect(litDecor(decor, BY_ID).has('hang')).toBe(true)
  })

  it('spreads them across the plan rather than clustering', () => {
    // Twenty in one corner and four spread far away: the far ones must be lit,
    // or eleven rooms of a twelve-room venue go dark.
    const decor = [
      ...Array.from({ length: 20 }, (_, index) => lamp(`near${index}`, index * 0.2, 0)),
      lamp('far1', 40, 0), lamp('far2', 0, 40), lamp('far3', 40, 40),
    ]
    const lit = litDecor(decor, BY_ID)
    expect(lit.has('far1') && lit.has('far2') && lit.has('far3')).toBe(true)
  })

  it('ignores hidden pieces and ones turned down to nothing', () => {
    const off = { ...lamp('off', 1, 1), lightIntensity: 0 } as PlacedDecor
    const hidden = { ...lamp('hidden', 2, 2), visible: false } as PlacedDecor
    expect(litDecor([lamp('on', 0, 0), off, hidden], BY_ID)).toEqual(new Set(['on']))
  })
})
