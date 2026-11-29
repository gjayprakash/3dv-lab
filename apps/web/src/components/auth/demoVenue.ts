import type { Vector3Tuple } from '../../types'
import type { DecorColors, DecorPrimitiveKind } from '../../types/venue'
import { WALL_HEIGHT } from './demoPlan'

/**
 * How the demo venue is dressed, and in what colours.
 *
 * Shared because two pages stand this room up: the sign-in panel and the
 * landing page's 3D section. One definition means they cannot drift into
 * being two different venues, and the pieces are the studio's own parametric
 * primitives — no mesh downloads, the same painter the product uses.
 */

/** Slot colours per piece: ivory linen, gold frames, blush and sage accents. */
export const LINEN: DecorColors = { fabricColor: '#f2eadc', frameColor: '#c9a227', accentColor: '#d99089' }
const CHAIR: DecorColors = { fabricColor: '#eadbd3', frameColor: '#c9a227', accentColor: '#d07068' }
const FLORAL: DecorColors = { fabricColor: '#e6a3a0', frameColor: '#c9a227', accentColor: '#8fa98a' }
const DRAPE: DecorColors = { fabricColor: '#ead0c8', frameColor: '#c9a227', accentColor: '#c9a227' }
const CHANDELIER: DecorColors = { fabricColor: '#f7e4c0', frameColor: '#d4af37', accentColor: '#ffe6bd' }
const UPLIGHT: DecorColors = { fabricColor: '#e8c48a', frameColor: '#2b2622', accentColor: '#a8803f' }
const RISER: DecorColors = { fabricColor: '#f4efe6', frameColor: '#d9c8a9', accentColor: '#c9a227' }
const RUNNER: DecorColors = { fabricColor: '#f6f0e6', frameColor: '#e6a3a0', accentColor: '#c9a227' }
const CANDLE: DecorColors = { fabricColor: '#fff2d6', frameColor: '#c9a227', accentColor: '#ffe0a8' }

export const WALL_COLOR = '#ece2d2'
export const FLOOR_COLOR = '#9a8064'
export const BLUEPRINT = '#e0b64a'
export const FOG = '#11151b'

// ------------------------------------------------------------- placements --

export interface Placement {
  readonly kind: DecorPrimitiveKind
  readonly colors: DecorColors
  /** World position; plan `(x, y)` is world `(x, 0, -y)`. */
  readonly at: Vector3Tuple
  readonly rotationY?: number
  readonly scale?: number
}

/** Banquet tables in two columns flanking the runner, in plan space. */
export const TABLE_COLUMNS = [-6.2, -3.2, -0.2] as const
export const TABLE_ROWS = [-2.9, 2.9] as const

/** Everything on the floor and ceiling, in the order it arrives. */
export const PLACEMENTS: readonly Placement[] = (() => {
  const out: Placement[] = []

  // The ceremony end first, since it is the focal point.
  out.push({ kind: 'stage-riser', colors: RISER, at: [-10.3, 0, 0], rotationY: Math.PI / 2 })
  out.push({ kind: 'floral-arch', colors: FLORAL, at: [-10.3, 0.5, 0], rotationY: Math.PI / 2 })
  out.push({ kind: 'aisle-runner', colors: RUNNER, at: [-4, 0, 0], rotationY: Math.PI / 2 })
  for (const z of [-1.55, 1.55]) {
    // Drapes hang 3.1 m, taller than these walls; scaled to sit beneath them.
    out.push({ kind: 'drape-panel', colors: DRAPE, at: [-11.36, 0, z], rotationY: Math.PI / 2, scale: 0.86 })
  }
  for (const z of [-2.1, 2.1]) {
    out.push({ kind: 'pedestal-arrangement', colors: FLORAL, at: [-9.5, 0, z] })
  }

  for (const x of TABLE_COLUMNS) {
    for (const y of TABLE_ROWS) {
      const z = -y
      out.push({ kind: 'dining-table', colors: LINEN, at: [x, 0, z] })
      out.push({ kind: 'candelabra', colors: CANDLE, at: [x, 0.8, z], scale: 0.8 })
      // Two chairs a side. The armchair's back sits at -z, so a chair on the
      // +z side of the table turns to face it.
      for (const dx of [-0.42, 0.42]) {
        out.push({ kind: 'armchair', colors: CHAIR, at: [x + dx, 0, z - 0.92], scale: 0.82 })
        out.push({ kind: 'armchair', colors: CHAIR, at: [x + dx, 0, z + 0.92], rotationY: Math.PI, scale: 0.82 })
      }
    }
  }

  for (const x of TABLE_COLUMNS) {
    out.push({ kind: 'chandelier', colors: CHANDELIER, at: [x, WALL_HEIGHT - 0.06, 0] })
  }

  for (const [x, z] of [[-8.5, -4.9], [-8.5, 4.9], [3.9, -4.9], [3.9, 4.9]] as const) {
    out.push({ kind: 'uplight', colors: UPLIGHT, at: [x, 0, z] })
  }
  return out
})()

/** Where the chandeliers' light comes from, and when in the sweep they arrive. */
export const CHANDELIER_LIGHTS: readonly Vector3Tuple[] = TABLE_COLUMNS.map((x) => [
  x,
  WALL_HEIGHT - 0.7,
  0,
])
export const FIRST_CHANDELIER = PLACEMENTS.findIndex((item) => item.kind === 'chandelier')

