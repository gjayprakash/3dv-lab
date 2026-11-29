import { BadGatewayException, Injectable, Logger } from '@nestjs/common'
import OpenAI from 'openai'
import type { ChatCompletionContentPart, ChatCompletionMessageParam } from 'openai/resources/chat/completions'
import type {
  AiUsageReceipt,
  CandidateRole,
  CandidateVerdict,
  CleanupResponse,
  CleanupResult,
  OpeningKind,
  OpeningSpec,
} from '@venue/shared'
import { CANDIDATE_ROLES, CLEANUP_RESULT_SCHEMA, OPENING_KINDS, OPENING_WIDTH_METRES } from '@venue/shared'
import { MeshService } from '../mesh/mesh.service'
import type { CleanupRequestDto } from './cleanup.dto'
import { jsonFromReply } from '../mesh/reply-json'

/** Who is asking, for the usage row. */
export interface CleanupCaller {
  readonly userId: string
  readonly sessionId: string | null
}

const DEFAULT_MODEL = 'google/gemini-2.5-flash'
/** Tried once when the first model's answer is not JSON at all. */
const FALLBACK_MODEL = 'openai/gpt-4o'

/**
 * What the model is for: reading, not drawing.
 *
 * It sees the page and an overlay in which every painted path carries a
 * number, and it answers about the numbers — what each depicts, whether it
 * should stand as a wall, and where the doorways are as fractions along a
 * numbered path. It is never given a coordinate and never asked for one; the
 * client cuts what it names. So the prompt is about reading a drawing the way
 * a drafter does, and about deferring to the detector when unsure.
 */
const SYSTEM_PROMPT = `You are an architectural drafter reading a wedding venue's floor plan so it can be built in 3D. Respond only with JSON matching the schema.

You are given the page, and the same page with every painted path drawn over it in colour and numbered: teal paths are ones the detector already treats as walls, orange ones it rejected. The candidate table lists each number with the detector's facts — stroke weight, whether it touches the wall network, whether it lies inside the building, its length in metres.

Classify each numbered candidate by what it depicts: structural walls and internal partitions on one side; furniture, stages and risers, counters and bars, tables and chairs, plants, text, dimension lines and their ticks, legends, north arrows, and door leaves on the other. Set "keep" true only for walls and partitions that should be extruded. Furniture pushed against a wall is still furniture; a stage or counter drawn as heavily as a wall is still not a wall; a line of text or hatching in wall weight is not a wall. If the detector kept a path and you are unsure, keep it.

Find every doorway, and above all the main entrance or gate. Look for gaps in the perimeter, double lines across a wall, arrows, the words ENTRY, ENTRANCE, EXIT, GATE, IN, OUT, swing arcs, thresholds and steps. Report each as an opening on the wall candidate it belongs to: "candidateId" is that wall's number, "alongFraction" is where the opening's centre sits along that path as drawn (0 at its start, 1 at its end), "widthMetres" is the opening's width — a single door about 0.9, a double door about 1.8, a gate or arch 2 to 4 — and "kind" says which. Put any word the drawing writes beside it in "label", or "".

Never change, move or invent geometry: you name numbers and fractions, and code does the cutting. If you can read a dimension — "24.00 m", "12 m" — report it in "scaleHint" as its text and its metres; otherwise give text "" and metres 0. "notes" is one sentence on what you saw. "confidence" is 0 to 1.`

@Injectable()
export class CleanupService {
  private readonly logger = new Logger(CleanupService.name)
  private readonly model: string

  constructor(private readonly mesh: MeshService) {
    this.model = mesh.model('MESH_VISION_MODEL', DEFAULT_MODEL)
  }

  /**
   * One reading, and the receipt for what it took. A first model that answers
   * with something other than JSON is tried once more on the fallback; both
   * calls are on the receipt, and a failure carries it too.
   */
  async clean(caller: CleanupCaller, dto: CleanupRequestDto): Promise<CleanupResponse> {
    this.mesh.ensureConfigured('Clean with AI')
    const messages = CleanupService.messagesFor(dto)
    const ctx = { userId: caller.userId, projectId: dto.projectId ?? null, sessionId: caller.sessionId, feature: 'cleanup' as const }
    const eventIds: (string | null)[] = []

    let raw = await this.complete({ ...ctx, purpose: 'cleanup', attemptNo: 1 }, this.model, messages, eventIds)
    if (raw === null) {
      this.logger.warn(`${this.model} returned no parseable JSON; retrying with ${FALLBACK_MODEL}`)
      raw = await this.complete({ ...ctx, purpose: 'cleanup-fallback', attemptNo: 2, isRetry: true }, FALLBACK_MODEL, messages, eventIds)
    }
    if (raw === null) throw await this.refused('The drafter model did not return a usable answer.', eventIds)
    try {
      const result = CleanupService.normalize(raw, dto)
      return { result, usage: await this.mesh.receipt(eventIds) }
    } catch (cause) {
      if (cause instanceof BadGatewayException) {
        await this.mesh.markInvalidOutput(eventIds[eventIds.length - 1] ?? null, cause.message)
        throw await this.refused(cause.message, eventIds)
      }
      throw cause
    }
  }

  /** A 502 that carries the receipt, so a failed call's cost is not lost with the error. */
  private async refused(message: string, eventIds: readonly (string | null)[]): Promise<BadGatewayException> {
    const usage: AiUsageReceipt | null = await this.mesh.receipt(eventIds)
    return new BadGatewayException({ statusCode: 502, message, error: 'Bad Gateway', usage })
  }

  /** The table as text, then the two pictures at full detail: the numbers must be legible. */
  private static messagesFor(dto: CleanupRequestDto): ChatCompletionMessageParam[] {
    const parts: ChatCompletionContentPart[] = [
      {
        type: 'text',
        text: JSON.stringify({
          candidates: dto.candidates,
          textLabels: dto.textLabels,
          metresPerUnit: dto.metresPerUnit,
        }),
      },
      { type: 'image_url', image_url: { url: dto.pageImage, detail: 'high' } },
      { type: 'image_url', image_url: { url: dto.overlayImage, detail: 'high' } },
    ]
    return [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: parts },
    ]
  }

  /**
   * One metered completion, parsed; null when the answer is not JSON, which
   * is also written down against the row. A gateway or provider error becomes
   * a 502 carrying its message, not retried: a request the provider refused
   * would be refused again, and a retry is a second bill.
   */
  private async complete(
    ctx: Parameters<MeshService['complete']>[0],
    model: string,
    messages: ChatCompletionMessageParam[],
    eventIds: (string | null)[],
  ): Promise<unknown | null> {
    let completion
    try {
      completion = await this.mesh.complete(ctx, {
        model,
        messages,
        temperature: 0,
        max_tokens: 4000,
        response_format: {
          type: 'json_schema',
          json_schema: { name: 'cleanup_result', schema: CLEANUP_RESULT_SCHEMA },
        },
      })
    } catch (cause) {
      if (cause instanceof OpenAI.APIError) {
        this.logger.error(`${model}: ${cause.status ?? 'network'} ${cause.message} (request ${cause.requestID ?? '?'})`)
        throw await this.refused(
          `The drafter model refused the request (${cause.status ?? 'no response'}): ${cause.message}`,
          eventIds,
        )
      }
      throw cause
    }
    eventIds.push(completion.eventId)

    // Named before parsing: a reply the cap cut short is not "not JSON".
    const cutOff = MeshService.truncationOf(completion.response)
    if (cutOff) {
      this.logger.warn(`${model}: ${cutOff}`)
      await this.mesh.markInvalidOutput(completion.eventId, cutOff)
      return null
    }
    const content = completion.response.choices[0]?.message.content
    if (typeof content !== 'string' || content.trim() === '') {
      await this.mesh.markInvalidOutput(completion.eventId, 'The answer was empty.')
      return null
    }
    try {
      return JSON.parse(jsonFromReply(content)) as unknown
    } catch {
      await this.mesh.markInvalidOutput(completion.eventId, 'The answer was not JSON.')
      return null
    }
  }

  /**
   * Whatever the model said, made safe to act on: every id must be a candidate
   * that was sent, every fraction lies in 0..1, every width is a doorway's,
   * and a candidate or opening named twice counts once.
   */
  private static normalize(raw: unknown, dto: CleanupRequestDto): CleanupResult {
    if (!isRecord(raw)) throw new BadGatewayException('The drafter model returned something other than a result.')
    const ids = new Set(dto.candidates.map((candidate) => candidate.id))

    const verdicts = new Map<number, CandidateVerdict>()
    for (const entry of Array.isArray(raw.verdicts) ? raw.verdicts : []) {
      if (!isRecord(entry) || typeof entry.id !== 'number' || !ids.has(entry.id) || verdicts.has(entry.id)) continue
      const role = typeof entry.role === 'string' && (CANDIDATE_ROLES as readonly string[]).includes(entry.role) ? (entry.role as CandidateRole) : 'unknown'
      verdicts.set(entry.id, { id: entry.id, role, keep: entry.keep === true })
    }

    const openings: OpeningSpec[] = []
    for (const entry of Array.isArray(raw.openings) ? raw.openings : []) {
      if (!isRecord(entry) || typeof entry.candidateId !== 'number' || !ids.has(entry.candidateId)) continue
      if (typeof entry.alongFraction !== 'number' || !Number.isFinite(entry.alongFraction)) continue
      const alongFraction = clamp(entry.alongFraction, 0, 1)
      if (openings.some((other) => other.candidateId === entry.candidateId && Math.abs(other.alongFraction - alongFraction) < 0.02)) continue
      const width = typeof entry.widthMetres === 'number' && Number.isFinite(entry.widthMetres) ? entry.widthMetres : 0.9
      const kind = typeof entry.kind === 'string' && (OPENING_KINDS as readonly string[]).includes(entry.kind) ? (entry.kind as OpeningKind) : 'gap'
      const label = typeof entry.label === 'string' ? entry.label.trim().slice(0, 40) : ''
      openings.push({
        candidateId: entry.candidateId,
        alongFraction,
        widthMetres: clamp(width, OPENING_WIDTH_METRES.min, OPENING_WIDTH_METRES.max),
        kind,
        ...(label ? { label } : {}),
      })
    }

    const hint = isRecord(raw.scaleHint) ? raw.scaleHint : null
    const scaleHint =
      hint && typeof hint.text === 'string' && hint.text.trim() !== '' && typeof hint.metres === 'number' && hint.metres > 0
        ? { text: hint.text.trim().slice(0, 40), metres: hint.metres }
        : null

    return {
      verdicts: [...verdicts.values()],
      openings,
      scaleHint,
      notes: typeof raw.notes === 'string' ? raw.notes.trim().slice(0, 300) : '',
      confidence: typeof raw.confidence === 'number' && Number.isFinite(raw.confidence) ? clamp(raw.confidence, 0, 1) : 0.5,
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const clamp = (value: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, value))

