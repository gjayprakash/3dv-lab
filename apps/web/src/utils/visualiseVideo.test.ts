import { describe, expect, it } from 'vitest'
import type { VideoCapabilities, VideoCheck, VisualiseVideoSummary } from '@venue/shared'
import { defaultSettings, etaFor, formatVideoEstimate, isRunning, provenanceOf, stageIndexOf, verdictLine, videoFileName, walkthroughBlockedReason } from './visualiseVideo'

const caps: VideoCapabilities = {
  configured: true,
  reason: null,
  provider: 'mesh',
  model: 'kling/kling-3.0-omni',
  durations: [5, 10],
  resolutions: ['720p', '1080p'],
  aspects: ['16:9', '9:16'],
  audio: true,
}

const video: VisualiseVideoSummary = {
  id: 'v1', canvasId: 'c1', outputId: 'o1', prompt: 'Film it as a walk.', durationSeconds: 5, resolution: '720p', aspect: '16:9', audio: false,
  provider: 'mesh', model: 'kling/kling-3.0-omni', status: 'ready', error: null, url: 'https://bucket/v.mp4', posterUrl: 'https://bucket/p.jpg',
  bytes: 2_000_000, width: 1280, height: 720, durationMs: 5040, costUsd: '0.045', check: null, createdAt: '2026-09-24T06:00:00.000Z', completedAt: '2026-09-24T06:02:00.000Z',
}

describe('what the modal opens with', () => {
  it('takes the shortest length, the smaller frame, and the shape of the look', () => {
    expect(defaultSettings(caps, { width: 1248, height: 832 })).toEqual({ durationSeconds: 5, resolution: '720p', aspect: '16:9', audio: false })
    expect(defaultSettings(caps, { width: 832, height: 1248 }).aspect).toBe('9:16')
  })

  it('reuses what was chosen last time, but only what this model still offers', () => {
    expect(defaultSettings(caps, null, { durationSeconds: 10, resolution: '1080p', audio: true }).durationSeconds).toBe(10)
    // A remembered thirty seconds on a model that films five or ten is not offered.
    expect(defaultSettings(caps, null, { durationSeconds: 30 }).durationSeconds).toBe(5)
    const silent: VideoCapabilities = { ...caps, audio: false }
    expect(defaultSettings(silent, null, { audio: true }).audio).toBe(false)
  })
})

describe('the money, before it is spent', () => {
  it('shows one attempt and the ceiling of two', () => {
    // The app's money formatter keeps the cents a fraction of a cent matters in.
    expect(formatVideoEstimate({ configured: true, perAttemptUsd: '0.048300', maxUsd: '0.096600' })).toBe('≈ $0.048 · at most $0.097 if we retry')
  })

  it('says so plainly when the provider does not publish a price', () => {
    expect(formatVideoEstimate({ configured: true, perAttemptUsd: null, maxUsd: null })).toBe('price unknown')
    expect(formatVideoEstimate(null)).toBe('price unknown')
  })
})

describe('what the film says about itself', () => {
  it('reads its length, quality, shape and cost off the row', () => {
    expect(provenanceOf(video)).toBe('5s · 720p · landscape · $0.045')
  })

  it('never calls an unchecked film checked', () => {
    expect(verdictLine(null)).toEqual({ tone: 'quiet', text: 'Not checked' })
    expect(verdictLine({ verdict: 'unchecked', score: null, notes: [], method: 'none' }).text).toBe('Not checked')
  })

  it('shows a pass quietly and a drift with what changed', () => {
    expect(verdictLine({ verdict: 'pass', score: 0.98, notes: [], method: 'video' })).toEqual({ tone: 'good', text: 'Checked: same venue' })
    const drift: VideoCheck = { verdict: 'drift', score: 0.6, notes: ['a second chandelier appears', 'the left pillar bends'], method: 'video' }
    expect(verdictLine(drift)).toEqual({ tone: 'warn', text: 'This video may have changed parts of your venue: a second chandelier appears; the left pillar bends' })
  })

  it('names the file after the venue, the theme and the day', () => {
    expect(videoFileName('Venue 23 Sep', 'Ivory Mandap', '2026-09-24T06:02:00.000Z')).toBe('venue-23-sep-ivory-mandap-walkthrough-20260924.mp4')
    expect(videoFileName('Venue', null, '2026-09-24T06:02:00.000Z')).toBe('venue-walkthrough-20260924.mp4')
  })
})

describe('the stages and the button', () => {
  it('counts the stages in the order they happen', () => {
    expect(stageIndexOf('queued')).toBe(0)
    expect(stageIndexOf('checking')).toBe(2)
    expect(stageIndexOf('ready')).toBe(-1)
  })

  it('knows which statuses are still working', () => {
    expect(isRunning({ status: 'generating' })).toBe(true)
    expect(isRunning({ status: 'ready' })).toBe(false)
    expect(isRunning(null)).toBe(false)
  })

  it('gives a longer wait for a longer clip', () => {
    expect(etaFor(5)).toContain('one to two')
    expect(etaFor(10)).toContain('two to three')
  })

  it('says why the button is off, in a sentence', () => {
    expect(walkthroughBlockedReason(caps, false)).toBe('Dress the venue first')
    expect(walkthroughBlockedReason(null, true)).toMatch(/Checking/)
    expect(walkthroughBlockedReason({ ...caps, configured: false, reason: 'MESH_API_KEY is missing' }, true)).toBe('MESH_API_KEY is missing')
    expect(walkthroughBlockedReason(caps, true)).toBeNull()
  })
})
