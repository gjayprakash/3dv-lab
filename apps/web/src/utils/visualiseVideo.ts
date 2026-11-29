import type { VideoAspect, VideoCapabilities, VideoCheck, VideoEstimate, VideoSettings, VisualiseVideoStatus, VisualiseVideoSummary } from '@venue/shared'
import { VIDEO_IN_PROGRESS } from '@venue/shared'
import { formatUsd } from './aiUsageFormat'

/**
 * What the walkthrough modal says, in one place: the stages, the money, the
 * verdict and the file name. Kept out of the component so the wording can be
 * checked without rendering anything.
 */

/** The stages, in the order they happen, as a person would describe them. */
export const VIDEO_STAGES: readonly { readonly status: VisualiseVideoStatus; readonly label: string }[] = [
  { status: 'queued', label: 'Starting' },
  { status: 'generating', label: 'Filming your venue' },
  { status: 'checking', label: "Checking it's still your venue" },
  { status: 'saving', label: 'Saving' },
]

export function stageIndexOf(status: VisualiseVideoStatus): number {
  return VIDEO_STAGES.findIndex((stage) => stage.status === status)
}

export function isRunning(video: { readonly status: VisualiseVideoStatus } | null | undefined): boolean {
  return !!video && VIDEO_IN_PROGRESS.includes(video.status)
}

/**
 * How long it takes, said honestly.
 *
 * A range rather than a countdown: the provider gives no progress, and a bar
 * that crawls to 90% and waits is worse than a sentence that was true.
 */
export function etaFor(durationSeconds: number): string {
  return durationSeconds > 6 ? 'usually two to three minutes' : 'usually one to two minutes'
}

/** "≈ $0.05 · at most $0.10 if we retry" — both numbers, before anything is spent. */
export function formatVideoEstimate(estimate: VideoEstimate | null): string {
  if (!estimate || estimate.perAttemptUsd === null) return 'price unknown'
  const per = formatUsd(estimate.perAttemptUsd, false)
  if (!estimate.maxUsd || estimate.maxUsd === estimate.perAttemptUsd) return `≈ ${per}`
  return `≈ ${per} · at most ${formatUsd(estimate.maxUsd, false)} if we retry`
}

/** The one line under the player: what it is, and what it cost. */
export function provenanceOf(video: VisualiseVideoSummary): string {
  const seconds = video.durationMs ? Math.round(video.durationMs / 1000) : video.durationSeconds
  return [`${seconds}s`, video.resolution, video.aspect === '9:16' ? 'portrait' : 'landscape', formatUsd(video.costUsd, false)].join(' · ')
}

/** What the check found, in the words the modal shows. */
export function verdictLine(check: VideoCheck | null): { readonly tone: 'good' | 'warn' | 'quiet'; readonly text: string } {
  if (!check || check.verdict === 'unchecked') return { tone: 'quiet', text: 'Not checked' }
  if (check.verdict === 'pass') return { tone: 'good', text: 'Checked: same venue' }
  const notes = check.notes.slice(0, 2).join('; ')
  return { tone: 'warn', text: notes ? `This video may have changed parts of your venue: ${notes}` : 'This video may have changed parts of your venue' }
}

/** `<canvas>-<theme>-walkthrough-<yyyymmdd>.mp4`, for the download the browser saves. */
export function videoFileName(canvasName: string, theme: string | null, when: string): string {
  const slug = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  const day = when.slice(0, 10).replace(/-/g, '')
  return [slug(canvasName) || 'venue', theme ? slug(theme) : null, 'walkthrough', day].filter(Boolean).join('-') + '.mp4'
}

/**
 * The settings a modal should open with.
 *
 * The shortest length the model offers, because a short clip has the fewest
 * frames to drift in; the smaller frame, because it is cheaper and this is
 * the first thing a user tries; and the shape the look itself is, so the film
 * is not cropped for no reason.
 */
export function defaultSettings(caps: VideoCapabilities, look: { readonly width: number; readonly height: number } | null, remembered?: Partial<VideoSettings>): VideoSettings {
  const aspect: VideoAspect = look && look.height > look.width ? '9:16' : '16:9'
  const duration = remembered?.durationSeconds && caps.durations.includes(remembered.durationSeconds) ? remembered.durationSeconds : (caps.durations[0] ?? 5)
  const resolution = remembered?.resolution && caps.resolutions.includes(remembered.resolution) ? remembered.resolution : (caps.resolutions[0] ?? '720p')
  return {
    durationSeconds: duration,
    resolution,
    aspect: remembered?.aspect && caps.aspects.includes(remembered.aspect) ? remembered.aspect : caps.aspects.includes(aspect) ? aspect : (caps.aspects[0] ?? '16:9'),
    audio: caps.audio ? (remembered?.audio ?? false) : false,
  }
}

/** Why the button is off, in a sentence, or null when it is on. */
export function walkthroughBlockedReason(caps: VideoCapabilities | null, hasLook: boolean): string | null {
  if (!hasLook) return 'Dress the venue first'
  if (!caps) return 'Checking what this server can film…'
  if (!caps.configured) return caps.reason ?? 'Video is not set up on this server'
  return null
}
