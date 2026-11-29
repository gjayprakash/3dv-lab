import { describe, expect, it } from 'vitest'
import type { VisualisationSummary } from '@venue/shared'
import { activeRunFor, hasSource, helperText, themeParamFor } from './styleSource'

const run = (id: string, themeId: string | null, status: VisualisationSummary['status'] = 'ready'): VisualisationSummary =>
  ({ id, themeId, status }) as unknown as VisualisationSummary

// Newest first, as the API lists them.
const runs = [run('r3', null), run('r2', 'crimson-court'), run('r1', 'ivory-mandap')]

describe('the URL parameter', () => {
  it('drops the theme for a reference and keeps it for boards', () => {
    expect(themeParamFor('reference', 'ivory-mandap', runs)).toBeNull()
    expect(themeParamFor('moodboard', 'ivory-mandap', runs)).toBe('ivory-mandap')
  })

  it('restores the last theme when switching back to boards with none chosen', () => {
    expect(themeParamFor('moodboard', null, runs)).toBe('crimson-court')
    expect(themeParamFor('moodboard', null, [run('r3', null)])).toBeNull()
  })
})

describe('the run a source shows', () => {
  it('shows reference runs for a reference and the theme’s runs for a board', () => {
    expect(activeRunFor(runs, 'reference', 'ivory-mandap')?.id).toBe('r3')
    expect(activeRunFor(runs, 'moodboard', 'ivory-mandap')?.id).toBe('r1')
    expect(activeRunFor(runs, 'moodboard', null)).toBeNull()
    expect(activeRunFor(runs, 'moodboard', 'pastel-pavilion')).toBeNull()
  })
})

describe('what Generate can send', () => {
  it('needs a reference photo for one source and a theme for the other', () => {
    expect(hasSource('reference', 'https://x/ref.jpg', null)).toBe(true)
    expect(hasSource('reference', null, 'ivory-mandap')).toBe(false)
    expect(hasSource('moodboard', null, 'ivory-mandap')).toBe(true)
    expect(hasSource('moodboard', 'https://x/ref.jpg', null)).toBe(false)
  })

  it('says a different line for each source', () => {
    expect(helperText('reference')).toMatch(/photo/i)
    expect(helperText('moodboard')).toMatch(/mood board/i)
    expect(helperText('reference')).not.toBe(helperText('moodboard'))
  })
})
