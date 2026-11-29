import { Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import OpenAI from 'openai'
import type { ChatCompletionContentPart } from 'openai/resources/chat/completions'
import type { VideoCheck } from '@venue/shared'
import { isRecord } from '../common/json'
import type { MeshCallContext } from '../mesh/mesh-call-context'
import { MeshService } from '../mesh/mesh.service'

/**
 * The second opinion: is the film still the couple's venue?
 *
 * A still render can be compared by eye in a second. A hundred and fifty
 * frames cannot, and the ways a video model fails are ways a single frame
 * hides: a pillar that bends as the camera passes it, a chandelier that
 * becomes two, a wall that slides. So every finished film is watched by a
 * model that is shown the picture it was supposed to stay faithful to, and
 * asked one question.
 *
 * It watches the clip itself rather than stills cut from it. The gateway's
 * completion route takes a `video_url` part — the same route the stylist
 * uses, with a different kind of attachment — which is both simpler than
 * extracting frames (no binary, no temporary files, nothing to install on the
 * deployment image) and strictly better at the job: flicker and morphing are
 * motion, and four stills are exactly where they hide.
 */
const DEFAULT_CHECK_MODEL = 'google/gemini-3.1-flash-lite'
/** Two frames a second is enough to catch a wall moving and keeps the bill small. */
const CHECK_FPS = 2
const CHECK_MAX_TOKENS = 600

const SYSTEM_PROMPT = `You are checking whether a short video is still a film of one specific real venue.

You are given a photograph of a decorated venue and a video that was generated from it: the photograph is the video's first frame, and the video should be a camera walking slowly through that same room with nothing else changed.

Watch the whole video. Judge one thing: is this the same room, dressed the same way, from the first frame to the last? Architecture — walls, pillars, arches, windows, doors, ceiling, floor, fixed lights — must not move, bend, multiply, disappear or turn into something else. The decoration must stay where the photograph puts it and must be complete from the first frame: decoration that appears, grows or is set up as the video plays is a change. The camera is allowed, and expected, to move. Fabric, flowers, leaves and candle flames are allowed to move gently. People, text and logos must not appear.

Two things are not changes. The photograph may have been fitted into the video's shape with soft blurred bands at the edges of the first frame; those bands are outside the photograph, not the venue changing. And as the camera walks, parts of the room the photograph did not show will come into view; judge those only for whether they belong to the same room — the same materials, the same style, the same decoration — not against the photograph.

"pass" means a viewer who knows the venue would say yes, that is our hall. "drift" means it is recognisably the same room but something changed that they would notice — a doubled fitting, a warped pillar, decor that slides, grows or arrives. "fail" means it stopped being that room, or people, text or a different space appeared.

"score" is 0 to 1: how much of the venue survived, where 1 is indistinguishable from the photograph.

"notes" names what changed, concretely and briefly — "a second chandelier appears around halfway", "the left pillar bends as the camera passes", "the camera never moves". An empty list when nothing changed. Never write reassurance; only what you saw.`

const CHECK_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['verdict', 'score', 'notes'],
  properties: {
    verdict: { type: 'string', enum: ['pass', 'drift', 'fail'] },
    score: { type: 'number' },
    notes: { type: 'array', items: { type: 'string' } },
  },
}

@Injectable()
export class VideoChecker {
  private readonly logger = new Logger(VideoChecker.name)
  readonly model: string
  private readonly enabled: boolean

  constructor(
    private readonly mesh: MeshService,
    config: ConfigService,
  ) {
    this.model = config.get<string>('MESH_VISION_MODEL')?.trim() || DEFAULT_CHECK_MODEL
    // On by default: a feature whose whole promise is "your venue" should not ship its own opt-out quietly.
    this.enabled = (config.get<string>('VISUALISE_VIDEO_CHECK')?.trim().toLowerCase() ?? 'true') !== 'false'
  }

  /**
   * Watches the film and says whether it is still the venue.
   *
   * Never throws: a check that cannot be made is `unchecked`, which the UI
   * shows as exactly that. Failing the film because the judge was unavailable
   * would throw away something the user paid for; passing it quietly would be
   * a lie.
   */
  async check(
    ctx: Omit<MeshCallContext, 'purpose'>,
    input: { readonly look: Buffer; readonly video: Buffer; readonly durationSeconds: number },
  ): Promise<{ readonly check: VideoCheck; readonly eventId: string | null }> {
    if (!this.enabled) return { check: unchecked('checking is turned off on this server'), eventId: null }
    const parts: ChatCompletionContentPart[] = [
      { type: 'text', text: `This video is ${input.durationSeconds} seconds long. The first image is the venue as it should look throughout.` },
      { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${input.look.toString('base64')}`, detail: 'high' } },
      // The gateway's own content part for video, with the sampling rate it reads
      // the clip at. `fps` is a string in the gateway's schema — a number is a
      // 422 ("Input should be a valid string"), which is how the first films
      // went unchecked.
      { type: 'video_url', video_url: { url: `data:video/mp4;base64,${input.video.toString('base64')}` }, fps: String(CHECK_FPS) } as unknown as ChatCompletionContentPart,
    ]

    try {
      const completion = await this.mesh.complete(
        { ...ctx, purpose: 'video-check' },
        {
          model: this.model,
          messages: [
            { role: 'system', content: SYSTEM_PROMPT },
            { role: 'user', content: parts },
          ],
          temperature: 0,
          max_tokens: CHECK_MAX_TOKENS,
          response_format: { type: 'json_schema', json_schema: { name: 'video_check', schema: CHECK_SCHEMA } },
        },
      )
      const parsed = parseCheck(completion.response.choices[0]?.message.content ?? null)
      if (!parsed) {
        this.logger.warn(`${this.model} did not return a usable verdict`)
        return { check: unchecked('the check did not come back in a form we could read'), eventId: completion.eventId }
      }
      return { check: parsed, eventId: completion.eventId }
    } catch (cause) {
      const message = cause instanceof OpenAI.APIError ? `${cause.status ?? 'no response'}: ${cause.message}` : cause instanceof Error ? cause.message : String(cause)
      this.logger.warn(`video check: ${message}`)
      return { check: unchecked('the check could not be run'), eventId: null }
    }
  }
}

/** A verdict of "nobody looked", with the reason in the notes so the UI can say why. */
function unchecked(reason: string): VideoCheck {
  return { verdict: 'unchecked', score: null, notes: [reason], method: 'none' }
}

/**
 * The model's answer, trusted only as far as it parses.
 *
 * A fenced block is unwrapped the way the stylist's answers are, and a
 * verdict that is not one of the three is no verdict at all — better
 * `unchecked` than a word the UI would colour green by accident.
 */
export function parseCheck(text: string | null): VideoCheck | null {
  if (!text) return null
  const body = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/, '').trim()
  let raw: unknown
  try {
    raw = JSON.parse(body)
  } catch {
    return null
  }
  if (!isRecord(raw)) return null
  const verdict = raw.verdict
  if (verdict !== 'pass' && verdict !== 'drift' && verdict !== 'fail') return null
  const score = typeof raw.score === 'number' && Number.isFinite(raw.score) ? Math.max(0, Math.min(1, raw.score)) : null
  const notes = Array.isArray(raw.notes) ? raw.notes.filter((note): note is string => typeof note === 'string' && note.trim() !== '').map((note) => note.trim()) : []
  return { verdict, score, notes, method: 'video' }
}
