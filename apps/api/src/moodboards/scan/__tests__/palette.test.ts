import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { paletteFromPixels } from '@venue/shared'

/** A run of pixels of one colour, RGB. */
function block(hex: string, count: number): number[] {
  const r = parseInt(hex.slice(1, 3), 16)
  const g = parseInt(hex.slice(3, 5), 16)
  const b = parseInt(hex.slice(5, 7), 16)
  return Array.from({ length: count * 3 }, (_, i) => [r, g, b][i % 3]!)
}

describe('paletteFromPixels', () => {
  it('ranks the colours by how much of the picture they cover, and weights them to one', () => {
    const data = [...block('#8b0000', 600), ...block('#c9a227', 300), ...block('#fdf6e3', 90)]
    const swatches = paletteFromPixels([{ data, channels: 3 }])
    assert.equal(swatches[0]?.hex, '#8b0000')
    assert.equal(swatches[1]?.hex, '#c9a227')
    assert.ok(Math.abs(swatches.reduce((sum, swatch) => sum + swatch.weight, 0) - 1) < 1e-6)
  })

  it('drops paper and ink on a board that has colour, and keeps them on one that has nothing else', () => {
    const colourful = paletteFromPixels([{ data: [...block('#ffffff', 900), ...block('#8b0000', 300), ...block('#c9a227', 300), ...block('#2e5d3a', 300)], channels: 3 }])
    assert.equal(colourful.some((swatch) => swatch.hex === '#ffffff'), false, 'paper white is background')
    const title = paletteFromPixels([{ data: [...block('#171614', 900), ...block('#ece1cc', 60)], channels: 3 }])
    assert.equal(title[0]?.hex, '#171614', 'a monochrome board keeps its greys rather than answering nothing')
  })

  it('reads several pictures as one palette and skips transparent pixels', () => {
    const rgba = [...Array.from({ length: 300 }, (_, i) => [0, 0, 255, 255][i % 4]!), ...Array.from({ length: 300 }, (_, i) => [255, 0, 0, 0][i % 4]!)]
    const swatches = paletteFromPixels([{ data: block('#c9a227', 300), channels: 3 }, { data: rgba, channels: 4 }])
    assert.ok(swatches.some((swatch) => swatch.hex === '#c9a227'))
    assert.ok(swatches.some((swatch) => swatch.hex === '#0000ff'))
    assert.equal(swatches.some((swatch) => swatch.hex === '#ff0000'), false, 'transparent red never counted')
  })
})
