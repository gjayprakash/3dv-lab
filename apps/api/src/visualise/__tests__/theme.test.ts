import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { BadRequestException } from '@nestjs/common'
import { HOUSE_PRESETS, latestRunFor, presetById } from '@venue/shared'
import { presetBoard, resolveTheme } from '../theme'

describe('resolveTheme', () => {
  it('reads a preset slug', () => {
    const theme = resolveTheme('crimson-court')
    assert.equal(theme.kind, 'preset')
    if (theme.kind === 'preset') assert.equal(theme.preset.name, 'Crimson Court')
  })

  it('reads a board uuid, lower-cased', () => {
    const theme = resolveTheme('5F3F0C2E-4B1A-4C3D-9E2F-1A2B3C4D5E6F')
    assert.deepEqual(theme, { kind: 'board', moodBoardId: '5f3f0c2e-4b1a-4c3d-9e2f-1a2b3c4d5e6f' })
  })

  it('refuses anything that is neither', () => {
    assert.throws(() => resolveTheme('purple-sangeet'), BadRequestException)
    assert.throws(() => resolveTheme('not a theme'), BadRequestException)
  })
})

describe('house presets', () => {
  it('have distinct slugs that never look like a uuid, each found by its id', () => {
    const ids = HOUSE_PRESETS.map((preset) => preset.id)
    assert.equal(new Set(ids).size, ids.length)
    for (const id of ids) {
      assert.match(id, /^[a-z]+(-[a-z]+)*$/, id)
      assert.equal(presetById(id)?.id, id)
    }
    assert.ok(HOUSE_PRESETS.length >= 6 && HOUSE_PRESETS.length <= 8)
  })

  it('each carry a palette of hexes, some pieces and a direction', () => {
    for (const preset of HOUSE_PRESETS) {
      assert.ok(preset.palette.length >= 3, preset.id)
      for (const hex of preset.palette) assert.match(hex, /^#[0-9a-f]{6}$/)
      assert.ok(preset.pieces.length >= 2, preset.id)
      assert.ok(preset.direction.length > 40, preset.id)
    }
  })

  it('stand in for a board with their pieces as objects and their direction as the page', () => {
    const board = presetBoard(HOUSE_PRESETS[0]!)
    assert.equal(board.previewUrl, null)
    assert.equal(board.objects.length, HOUSE_PRESETS[0]!.pieces.length)
    assert.ok(board.objects.every((o) => o.kind === 'item'))
    assert.equal(board.direction, HOUSE_PRESETS[0]!.direction)
  })
})

describe('latestRunFor', () => {
  const run = (id: string, themeId: string, status: 'ready' | 'failed' | 'rendering') =>
    ({ id, themeId, status, createdAt: id }) as unknown as import('@venue/shared').VisualisationSummary

  it('prefers the newest run that did not fail, and falls back to the newest failure', () => {
    // Newest first, as the API lists them.
    const runs = [run('c', 'a', 'failed'), run('b', 'a', 'ready'), run('a', 'a', 'ready'), run('z', 'other', 'ready')]
    assert.equal(latestRunFor(runs, 'a')?.id, 'b')
    assert.equal(latestRunFor([run('c', 'a', 'failed')], 'a')?.id, 'c')
    assert.equal(latestRunFor(runs, 'none'), null)
  })
})
