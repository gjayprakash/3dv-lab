import { describe, expect, it } from 'vitest'
import type { DecorationPlan, Zone } from '@venue/shared'
import { NEAR_BLACK, relativeLuminance } from '@venue/shared'
import { presetPlan } from './presets'
import { refinePlan } from './refine'

const PALETTE = [
  { hex: '#f6f1e8', weight: 0.4 },
  { hex: '#d9c8a9', weight: 0.3 },
  { hex: '#b3202c', weight: 0.2 },
  { hex: '#141414', weight: 0.1 },
]

const zone = (partial: Partial<Zone> & Pick<Zone, 'type' | 'decorId'>): Zone => ({
  colors: { fabricColor: '#b3202c', frameColor: '#c9a227', accentColor: '#f2a52b' },
  ...partial,
})

function answer(zones: Zone[]): DecorationPlan {
  return {
    styleName: 'Crimson Marigold',
    rationale: 'Because.',
    focalWall: 'shell#2',
    surfaces: { floor: '#d9c8a9', ceiling: '#f6f1e8', walls: '#f6f1e8', focalWall: '#b3202c', textureFocalWall: false },
    zones,
  }
}

describe('refinePlan', () => {
  const base = presetPlan('grand-reception', 'balanced', PALETTE)

  it('keeps every zone of the preset, whatever the model returns', () => {
    const refined = refinePlan(base, answer([zone({ type: 'tableGrid', decorId: 'dining-table' })]))
    expect(refined.zones.length).toBeGreaterThanOrEqual(base.zones.length)
    for (const original of base.zones) {
      expect(refined.zones.some((z) => z.type === original.type && z.decorId === original.decorId)).toBe(true)
    }
  })

  it('takes the colours the model chose for a zone it recognises', () => {
    const magenta = { fabricColor: '#f6f1e8', frameColor: '#c9a227', accentColor: '#b5286e' }
    const refined = refinePlan(base, answer([zone({ type: 'tableGrid', decorId: 'round-table', colors: magenta })]))
    const tables = refined.zones.find((z) => z.type === 'tableGrid')
    expect(tables?.colors).toEqual(magenta)
    // Its chairs and centrepieces are the preset's, not up for renegotiation.
    expect(tables?.companionDecorId).toBe('folding-chair')
    expect(tables?.centerpieceDecorId).toBe('centerpiece')
  })

  it('adds the layers the model offers and refuses a second structure', () => {
    const refined = refinePlan(
      base,
      answer([
        zone({ type: 'perimeter', decorId: 'candelabra', lightIntensity: 0.8 }),
        zone({ type: 'tableGrid', decorId: 'cocktail-table' }),
        zone({ type: 'danceFloor', decorId: 'dance-floor' }),
      ]),
    )
    expect(refined.zones.filter((z) => z.type === 'perimeter' && z.decorId === 'candelabra')).toHaveLength(1)
    expect(refined.zones.filter((z) => z.type === 'tableGrid')).toHaveLength(1)
    expect(refined.zones.filter((z) => z.type === 'danceFloor')).toHaveLength(1)
  })

  it('does not let a run of candelabra recolour the garlands', () => {
    const glow = { fabricColor: '#f6f1e8', frameColor: '#c9a227', accentColor: '#ffd9a0' }
    const refined = refinePlan(base, answer([zone({ type: 'perimeter', decorId: 'candelabra', colors: glow })]))
    const garlands = refined.zones.find((z) => z.decorId === 'marigold-garland')
    expect(garlands?.colors).toEqual(base.zones.find((z) => z.decorId === 'marigold-garland')?.colors)
  })

  it('lets nothing near-black through, from the model or the palette', () => {
    const dark = { fabricColor: '#141414', frameColor: '#000000', accentColor: '#101010' }
    const refined = refinePlan(
      base,
      { ...answer([zone({ type: 'stage', decorId: 'stage-riser', colors: dark })]), surfaces: { floor: '#141414', ceiling: '#141414', walls: '#141414', focalWall: '#141414', textureFocalWall: false } },
    )
    for (const z of refined.zones) {
      for (const hex of Object.values(z.colors)) expect(relativeLuminance(hex)).toBeGreaterThanOrEqual(NEAR_BLACK)
    }
    for (const hex of [refined.surfaces.floor, refined.surfaces.ceiling, refined.surfaces.walls, refined.surfaces.focalWall]) {
      expect(relativeLuminance(hex)).toBeGreaterThanOrEqual(NEAR_BLACK)
    }
    for (const z of base.zones) {
      for (const hex of Object.values(z.colors)) expect(relativeLuminance(hex)).toBeGreaterThanOrEqual(NEAR_BLACK)
    }
  })

  it('keeps the head of the room where the preset put it', () => {
    expect(refinePlan(base, answer([])).focalWall).toBe(base.focalWall)
  })
})

describe('refinePlan across rooms', () => {
  const colors = { fabricColor: '#f6f1e8', frameColor: '#c9a227', accentColor: '#7b1e3a' }
  const richer = { fabricColor: '#7b1e3a', frameColor: '#c9a227', accentColor: '#c9a227' }
  const plan = (zones: Zone[]): DecorationPlan => ({
    styleName: 'x', rationale: 'y', focalWall: 'auto',
    surfaces: { floor: '#f6f1e8', ceiling: '#f6f1e8', walls: '#f6f1e8', focalWall: '#c9a227', textureFocalWall: false },
    zones,
  })

  it('keeps every base zone in the room it was in', () => {
    const base = plan([
      { type: 'stage', decorId: 'stage-riser', colors },
      { type: 'dining', decorId: 'long-banquet-table', colors, room: 'room-1' },
      { type: 'greenery', decorId: 'potted-palm', colors, room: 'room-2' },
    ])
    // The model answers with the same zones, but puts them all in the hall.
    const model = plan([
      { type: 'stage', decorId: 'stage-riser', colors: richer },
      { type: 'dining', decorId: 'long-banquet-table', colors: richer },
      { type: 'greenery', decorId: 'potted-palm', colors: richer },
    ])
    const out = refinePlan(base, model)
    // Every base zone comes back, in the room it was in. What the model wrote
    // for the hall is a layer on the hall, never the side room's zone moved.
    expect(out.zones.slice(0, 3).map((zone) => [zone.type, zone.room ?? 'main'])).toEqual([
      ['stage', 'main'],
      ['dining', 'room-1'],
      ['greenery', 'room-2'],
    ])
    expect(out.zones.filter((zone) => zone.type === 'dining' && (zone.room ?? 'main') === 'room-1')).toHaveLength(1)
    expect(out.zones[0]?.colors.fabricColor).toBe(richer.fabricColor)
  })

  it('recolours a room from its own zone, not the room next door', () => {
    const base = plan([
      { type: 'stage', decorId: 'stage-riser', colors },
      { type: 'stage', decorId: 'stage-riser', colors, room: 'room-1' },
    ])
    // Only the side room's stage is restyled.
    const model = plan([{ type: 'stage', decorId: 'stage-riser', colors: richer, room: 'room-1' }])
    const out = refinePlan(base, model)
    expect(out.zones[0]?.colors.fabricColor).toBe(colors.fabricColor)
    expect(out.zones[1]?.colors.fabricColor).toBe(richer.fabricColor)
  })

  it('lets a second room have the structure the first already has', () => {
    const base = plan([{ type: 'tableGrid', decorId: 'round-table', colors }])
    const model = plan([
      { type: 'tableGrid', decorId: 'round-table', colors: richer, room: 'room-1' },
      { type: 'tableGrid', decorId: 'round-table', colors: richer },
    ])
    const out = refinePlan(base, model)
    // The hall's grid is refined in place; the side room's is a new zone. The
    // model's second grid for the hall is refused, as it always was.
    expect(out.zones).toHaveLength(2)
    expect(out.zones[1]?.room).toBe('room-1')
  })

  it('keeps a base zone the model forgot entirely', () => {
    const base = plan([
      { type: 'stage', decorId: 'stage-riser', colors },
      { type: 'bar', decorId: 'bar-counter', colors, room: 'room-1' },
    ])
    const out = refinePlan(base, plan([{ type: 'stage', decorId: 'stage-riser', colors: richer }]))
    expect(out.zones.some((zone) => zone.type === 'bar' && zone.room === 'room-1')).toBe(true)
  })
})
