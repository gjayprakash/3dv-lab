import { describe, expect, it } from 'vitest'
import type { LookCheck, MoodBoardSummary, VisualisationEstimate, VisualisationSummary, VisualiseCanvasSummary, VisualiseFolderSummary } from '@venue/shared'
import {
  briefStillHolds, describeStage, downloadName, formatActionCost, formatCleanCost, formatEstimate, paletteGradient, readyThemeIds, stageIndex, themeName, formatEstimateCeiling, verdictOf, UNFILED, unfiledOf, venuesIn } from './visualiseCanvas'

const estimate: VisualisationEstimate = {
  renderer: 'mesh', model: 'flux', configured: true, count: 4, perImageUsd: '0.0095', renderUsd: '0.038', briefUsd: '0.021', totalUsd: '0.059', checkUsd: '0.001000',
  maxUsd: '0.330000',
  cleanUsd: '0.0095',
}

describe('the estimate on the button', () => {
  it('says the count and the rounded total', () => {
    expect(formatEstimate(estimate)).toBe('4 looks · ≈ $0.059')
    expect(formatEstimate({ ...estimate, count: 1 })).toMatch(/^1 look ·/)
  })

  it('never calls an unpriced provider free', () => {
    expect(formatEstimate({ ...estimate, totalUsd: null })).toBe('4 looks · unpriced')
    expect(formatEstimate({ ...estimate, configured: false })).toBe('4 looks · not configured')
    expect(formatEstimate(null)).toBe('…')
  })

  it('prices a regenerate as the render alone and a rewrite as both stages', () => {
    expect(formatActionCost(estimate, 'regenerate')).toBe('≈ $0.038')
    expect(formatActionCost(estimate, 'rebrief')).toBe('≈ $0.059')
    expect(formatActionCost({ ...estimate, renderUsd: null }, 'regenerate')).toBe('unpriced')
    expect(formatActionCost(null, 'rebrief')).toBe('')
  })

  it('prices a clean as one image, and never as free', () => {
    expect(formatCleanCost(estimate)).toBe('≈ $0.0095')
    expect(formatCleanCost({ ...estimate, cleanUsd: null })).toBe('unpriced')
    expect(formatCleanCost({ ...estimate, configured: false })).toBe('not configured')
    expect(formatCleanCost(null)).toBe('…')
  })
})

describe('the overlay', () => {
  it('names each stage and knows which step it is on', () => {
    expect(describeStage('briefing')).toMatch(/Reading the venue/)
    expect(describeStage('rendering')).toMatch(/Rendering/)
    expect(stageIndex('pending')).toBe(0)
    expect(stageIndex('briefing')).toBe(0)
    expect(stageIndex('rendering')).toBe(1)
    expect(stageIndex('ready')).toBe(2)
    expect(stageIndex('failed')).toBe(-1)
  })
})

describe('whether the brief still holds', () => {
  const ready = { status: 'ready' as const, outputCount: 4, brief: {}, eventFunction: 'pheras', areaKind: 'hall', notes: null }
  const canvas = { eventFunction: 'pheras', areaKind: 'hall' }

  it('holds for a finished look with the same answers and no new words', () => {
    expect(briefStillHolds(ready, canvas, '')).toBe(true)
    expect(briefStillHolds({ ...ready, notes: 'keep the chandeliers' }, canvas, ' keep the chandeliers ')).toBe(true)
  })

  it('does not hold once the answers or the notes change, or when there is nothing finished to hold', () => {
    expect(briefStillHolds(ready, { ...canvas, areaKind: 'lawn' }, '')).toBe(false)
    expect(briefStillHolds(ready, canvas, 'no stage')).toBe(false)
    expect(briefStillHolds({ ...ready, notes: 'no stage' }, canvas, '')).toBe(false)
    expect(briefStillHolds({ ...ready, status: 'failed' }, canvas, '')).toBe(false)
    expect(briefStillHolds({ ...ready, brief: null }, canvas, '')).toBe(false)
    expect(briefStillHolds(null, canvas, '')).toBe(false)
  })
})

describe('themes', () => {
  const boards = [{ id: 'b1', name: 'Rustic Gold' }] as unknown as MoodBoardSummary[]

  it('names a board, a preset, or admits it does not know', () => {
    expect(themeName('b1', boards)).toBe('Rustic Gold')
    expect(themeName('ivory-mandap', boards)).toBe('Ivory Mandap')
    expect(themeName('gone', boards)).toBe('Theme')
    expect(themeName(null, boards)).toBe('Reference photo')
  })

  it('marks only the themes with a finished look', () => {
    const run = (themeId: string, status: VisualisationSummary['status'], outputCount: number): VisualisationSummary =>
      ({ themeId, status, outputCount }) as unknown as VisualisationSummary
    const ready = readyThemeIds([run('a', 'ready', 4), run('b', 'failed', 0), run('c', 'rendering', 1), run('d', 'ready', 0)])
    expect([...ready]).toEqual(['a'])
  })

  it('draws a palette as hard-edged bands', () => {
    const css = paletteGradient(['#111111', '#222222'])
    expect(css).toBe('linear-gradient(135deg, #111111 0.00% 50.00%, #222222 50.00% 100.00%)')
    expect(paletteGradient([])).toMatch(/^linear-gradient/)
  })

  it('names a download after the room and the look', () => {
    expect(downloadName('Main Hall', 'Ivory Mandap', 1)).toBe('main-hall--ivory-mandap-2.jpg')
    expect(downloadName('!!', '', 0)).toBe('look--look-1.jpg')
  })
})

describe('the ceiling on the button', () => {
  it('says what a run could cost if every look is retried, and nothing when that is the total', () => {
    expect(formatEstimateCeiling(estimate)).toBe('up to ≈ $0.330 if looks are retried')
    expect(formatEstimateCeiling({ ...estimate, maxUsd: estimate.totalUsd })).toBe('')
    expect(formatEstimateCeiling({ ...estimate, maxUsd: null })).toBe('')
    expect(formatEstimateCeiling(null)).toBe('')
  })
})

describe('what the gate said about a look', () => {
  const pass: LookCheck = { verdict: 'pass', frameKept: true, edgeAgreement: 0.9, sameVenue: true, keepMissing: [], addedArchitecture: [], timeOfDay: 'night', lightingMatches: true, shown: ['brass lantern'], missing: [], people: false, text: false, notes: [], method: 'judge' }

  it('is quiet on a pass and silent on a look nobody checked', () => {
    expect(verdictOf(pass)).toEqual({ tone: 'pass', text: 'Checked: same venue, as briefed' })
    expect(verdictOf(null)).toEqual({ tone: 'none', text: '' })
    expect(verdictOf({ ...pass, verdict: 'unchecked', method: 'none' }).tone).toBe('none')
  })

  it('names what failed, in the order a decorator would ask about it', () => {
    const drift: LookCheck = { ...pass, verdict: 'drift', missing: ['brass lantern'], lightingMatches: false, timeOfDay: 'afternoon' }
    expect(verdictOf(drift)).toEqual({ tone: 'warn', text: 'Missing from the board: brass lantern · Lighting: afternoon' })
    expect(verdictOf({ ...pass, verdict: 'fail', frameKept: false }).text).toBe('The frame changed shape')
    expect(verdictOf({ ...pass, verdict: 'drift', notes: ['the left pillar bends'] }).text).toBe('the left pillar bends')
  })
})

describe('which venues belong where', () => {
  const folder = (id: string, name: string): VisualiseFolderSummary => ({ id, name, description: null, venueCount: 0, coverUrl: null, createdAt: '', updatedAt: '' })
  const venue = (id: string, folderId: string | null): VisualiseCanvasSummary =>
    ({ id, folderId, name: id } as unknown as VisualiseCanvasSummary)

  it('lists a wedding’s own venues, and nobody else’s', () => {
    const canvases = [venue('a', 'f1'), venue('b', null), venue('c', 'f2')]
    const folders = [folder('f1', 'Haldi weekend'), folder('f2', 'Reception')]
    expect(venuesIn('f1', canvases, folders).map((item) => item.id)).toEqual(['a'])
    expect(venuesIn('f2', canvases, folders).map((item) => item.id)).toEqual(['c'])
  })

  it('gathers the loose ones under Unfiled', () => {
    const canvases = [venue('a', 'f1'), venue('b', null)]
    expect(venuesIn(UNFILED, canvases, [folder('f1', 'Haldi weekend')]).map((item) => item.id)).toEqual(['b'])
  })

  /**
   * Archiving a wedding writes nothing to its venues, so this fallback is the
   * only thing that keeps them reachable. Without it they would have no
   * screen that lists them at all.
   */
  it('counts a venue whose wedding is gone as unfiled', () => {
    const canvases = [venue('a', 'archived'), venue('b', null)]
    const folders = [folder('f1', 'Haldi weekend')]
    expect(unfiledOf(canvases, folders).map((item) => item.id)).toEqual(['a', 'b'])
    expect(venuesIn(UNFILED, canvases, folders).map((item) => item.id)).toEqual(['a', 'b'])
  })

  it('has nothing unfiled when every venue has a wedding', () => {
    expect(unfiledOf([venue('a', 'f1')], [folder('f1', 'Haldi weekend')])).toEqual([])
  })
})
