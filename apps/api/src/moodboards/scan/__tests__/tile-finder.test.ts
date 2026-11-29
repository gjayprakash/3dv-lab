import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { COLLAGE_MIN_TILES, findTiles, type Raster } from '../tile-finder'

const CREAM: [number, number, number] = [245, 242, 235]

/** A blank sheet in the page's own colour, to draw a mock board on. */
function sheet(width: number, height: number): { raster: Raster; data: Uint8Array } {
  const data = new Uint8Array(width * height * 3)
  for (let i = 0; i < width * height; i += 1) {
    data[i * 3] = CREAM[0]
    data[i * 3 + 1] = CREAM[1]
    data[i * 3 + 2] = CREAM[2]
  }
  return { raster: { data, width, height, channels: 3 }, data }
}

/** A photograph: dense and varied, which is what tells one from a swatch. */
function photo(data: Uint8Array, W: number, x: number, y: number, w: number, h: number): void {
  for (let yy = y; yy < y + h; yy += 1) {
    for (let xx = x; xx < x + w; xx += 1) {
      const o = (yy * W + xx) * 3
      const noisy = ((xx * 37 + yy * 61) % 200)
      data[o] = noisy
      data[o + 1] = (noisy * 3) % 200
      data[o + 2] = (noisy * 7) % 200
    }
  }
}

/** A flat block: a colour swatch or a title panel, not an object. */
function flat(data: Uint8Array, W: number, x: number, y: number, w: number, h: number, rgb: [number, number, number]): void {
  for (let yy = y; yy < y + h; yy += 1) {
    for (let xx = x; xx < x + w; xx += 1) {
      const o = (yy * W + xx) * 3
      data[o] = rgb[0]
      data[o + 1] = rgb[1]
      data[o + 2] = rgb[2]
    }
  }
}

describe('findTiles', () => {
  it('finds a grid of pictures and gives back their exact rectangles', () => {
    const W = 700, H = 500
    const { raster, data } = sheet(W, H)
    const placed = [
      { x: 40, y: 40, w: 140, h: 120 },
      { x: 220, y: 40, w: 140, h: 120 },
      { x: 400, y: 40, w: 140, h: 120 },
      { x: 40, y: 220, w: 140, h: 120 },
      { x: 220, y: 220, w: 140, h: 120 },
    ]
    for (const p of placed) photo(data, W, p.x, p.y, p.w, p.h)

    const found = findTiles(raster)
    assert.equal(found.length, placed.length)
    // Exact, not approximate: the rectangles come from the pixels, not a guess.
    for (const [i, box] of found.entries()) {
      const want = placed[i]
      assert.ok(want)
      assert.ok(Math.abs(box.x - want.x) <= 1 && Math.abs(box.y - want.y) <= 1, `tile ${i} position`)
      assert.ok(Math.abs(box.w - want.w) <= 2 && Math.abs(box.h - want.h) <= 2, `tile ${i} size`)
    }
  })

  it('reads them top to bottom, then left to right', () => {
    const W = 700, H = 500
    const { raster, data } = sheet(W, H)
    photo(data, W, 400, 40, 140, 120)
    photo(data, W, 40, 40, 140, 120)
    photo(data, W, 40, 260, 140, 120)
    photo(data, W, 400, 260, 140, 120)
    const found = findTiles(raster)
    assert.deepEqual(found.map((b) => [b.x, b.y]), [[40, 40], [400, 40], [40, 260], [400, 260]])
  })

  it('ignores colour swatches and flat panels, which are not objects', () => {
    const W = 700, H = 400
    const { raster, data } = sheet(W, H)
    photo(data, W, 40, 40, 160, 160)
    flat(data, W, 260, 40, 160, 160, [120, 130, 90])
    flat(data, W, 470, 40, 160, 160, [190, 150, 110])
    const found = findTiles(raster)
    assert.equal(found.length, 1)
    assert.equal(found[0]?.x, 40)
  })

  it('separates tiles a hairline rule would otherwise weld together', () => {
    const W = 700, H = 300
    const { raster, data } = sheet(W, H)
    photo(data, W, 40, 60, 150, 150)
    photo(data, W, 230, 60, 150, 150)
    // A section rule running under the heading, straight across both.
    flat(data, W, 40, 40, 340, 1, [90, 90, 90])
    const found = findTiles(raster)
    assert.equal(found.length, 2, 'the rule is eroded away rather than joining them')
  })

  it('finds nothing on a page that is not a grid at all', () => {
    const W = 600, H = 400
    const { raster, data } = sheet(W, H)
    // One picture filling the page is a page, not a sheet of tiles.
    photo(data, W, 20, 20, 560, 360)
    assert.ok(findTiles(raster).length < COLLAGE_MIN_TILES)
    assert.deepEqual(findTiles(sheet(300, 200).raster), [], 'a blank sheet has nothing on it')
  })

  it('refuses a raster too small to hold a tile', () => {
    assert.deepEqual(findTiles(sheet(20, 20).raster), [])
  })
})
