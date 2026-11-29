/**
 * "Clean with AI": the contract between the studio, the API and the model for
 * a second opinion on a parsed floor plan.
 *
 * The one rule: **the model labels, code cuts.** The parser has already sorted
 * the page's painted paths into walls and not-walls and numbered every one of
 * them. The model is shown the page and the numbered overlay and answers only
 * with verdicts on those numbers — wall or furniture, keep or drop — and with
 * openings named as *fractions along* an existing candidate's length. It never
 * outputs a coordinate and never draws a wall. Client code then drops what it
 * rejected, cuts the openings it named, and straightens what remains within
 * fixed, small tolerances. The drawing's geometry is preserved; nothing is
 * invented; and when the call fails or is skipped, the result is exactly the
 * parser's own.
 */

/** What a numbered path depicts, in the model's judgement. */
import type { AiUsageReceipt } from './aiUsage'

export type CandidateRole =
  | 'wall'
  | 'partition'
  | 'furniture'
  | 'fixture'
  | 'stage'
  | 'annotation'
  | 'text'
  | 'door-leaf'
  | 'unknown'

export type OpeningKind = 'entrance' | 'door' | 'double-door' | 'window' | 'arch' | 'gap'

/** One candidate as the model sees it: the detector's facts, in metres. */
export interface CleanupCandidateIn {
  readonly id: number
  readonly widthClass: 'heavy' | 'medium' | 'thin'
  readonly attached: boolean
  readonly insideEnvelope: boolean
  /** The detector's own verdict, which the model should only overrule with reason. */
  readonly kept: boolean
  readonly curved: boolean
  readonly closed: boolean
  readonly lengthMetres: number
  readonly bboxMetres: { readonly w: number; readonly h: number }
  readonly nearestText?: string
}

export interface CleanupRequest {
  /** The original page, as a PNG data URL. */
  readonly pageImage: string
  /** The same page with every candidate drawn, numbered and coloured by verdict. */
  readonly overlayImage: string
  readonly candidates: readonly CleanupCandidateIn[]
  readonly textLabels: readonly string[]
  /** Read off the drawing's dimension labels, or null when it carries none. */
  readonly metresPerUnit: number | null
  /** The open project, when the plan is being added from inside one, so the cost is filed under it. */
  readonly projectId?: string
}

/** The drafter's answer, with what asking for it cost. */
export interface CleanupResponse {
  readonly result: CleanupResult
  /** Null only when the usage row could not be written; the result is unaffected. */
  readonly usage: AiUsageReceipt | null
}

export interface CandidateVerdict {
  readonly id: number
  readonly role: CandidateRole
  /** True only for walls and partitions that should stand in 3D. */
  readonly keep: boolean
}

/**
 * An opening, placed without a coordinate: on which candidate, how far along
 * it, how wide. The client finds the segment and cuts it.
 */
export interface OpeningSpec {
  readonly candidateId: number
  /** 0..1 along the candidate's path length; the centre of the opening. */
  readonly alongFraction: number
  readonly widthMetres: number
  readonly kind: OpeningKind
  /** Text the drawing put beside it, e.g. "ENTRANCE". */
  readonly label?: string
}

export interface CleanupResult {
  readonly verdicts: readonly CandidateVerdict[]
  readonly openings: readonly OpeningSpec[]
  /** A dimension the model could read, with the metres it names; null when none. */
  readonly scaleHint: { readonly text: string; readonly metres: number } | null
  /** One sentence. */
  readonly notes: string
  /** 0..1. */
  readonly confidence: number
}

/** Openings narrower or wider than a doorway can be are the model misreading. */
export const OPENING_WIDTH_METRES = { min: 0.6, max: 6 } as const

export const CANDIDATE_ROLES: readonly CandidateRole[] = [
  'wall',
  'partition',
  'furniture',
  'fixture',
  'stage',
  'annotation',
  'text',
  'door-leaf',
  'unknown',
]

export const OPENING_KINDS: readonly OpeningKind[] = ['entrance', 'door', 'double-door', 'window', 'arch', 'gap']

/**
 * JSON Schema for `CleanupResult`, as sent to the model.
 *
 * Plain on purpose, like the decoration schema: constrained decoders reject
 * patterns, bounds, length limits and type unions, so there are none. The
 * optional `label` is a required string that may be empty, and `scaleHint` is
 * a required object whose empty `text` means "none"; the API maps both back.
 * Every bound that is missing here — fractions in 0..1, widths in metres, ids
 * that exist — is re-checked in code on the way out.
 */
export const CLEANUP_RESULT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['verdicts', 'openings', 'scaleHint', 'notes', 'confidence'],
  properties: {
    verdicts: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'role', 'keep'],
        properties: {
          id: { type: 'integer' },
          role: { type: 'string', enum: [...CANDIDATE_ROLES] },
          keep: { type: 'boolean' },
        },
      },
    },
    openings: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['candidateId', 'alongFraction', 'widthMetres', 'kind', 'label'],
        properties: {
          candidateId: { type: 'integer' },
          alongFraction: { type: 'number' },
          widthMetres: { type: 'number' },
          kind: { type: 'string', enum: [...OPENING_KINDS] },
          label: { type: 'string' },
        },
      },
    },
    scaleHint: {
      type: 'object',
      additionalProperties: false,
      required: ['text', 'metres'],
      properties: {
        text: { type: 'string' },
        metres: { type: 'number' },
      },
    },
    notes: { type: 'string' },
    confidence: { type: 'number' },
  },
}
