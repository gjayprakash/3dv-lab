import { Injectable } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import {
  isRecord,
  readBool,
  readDecimalString,
  readInt,
  readNumber,
  readRecord,
  readString,
  readStringMap,
  type JsonRecord,
} from '../common/json'

export const DEFAULT_MESH_BASE_URL = 'https://api.meshapi.ai/v1'
/** Usage lookups run in background jobs; one slow answer must not hold the rest. */
const TIMEOUT_MS = 5_000

export type MeshOutcome = 'success' | 'error' | 'rejected' | 'pending' | 'unknown'

/**
 * Mesh's record of one request, as `/usage/requests/{id}` and `/usage/events`
 * describe it. Anything Mesh did not report is null, never guessed.
 */
export interface MeshUsageEvent {
  readonly requestId: string | null
  readonly outcome: MeshOutcome
  readonly model: string | null
  readonly modelRequested: string | null
  readonly provider: string | null
  readonly httpStatus: number | null
  readonly latencyMs: number | null
  readonly providerLatencyMs: number | null
  readonly platformLatencyMs: number | null
  readonly ttftMs: number | null
  readonly tokensPerSecond: number | null
  readonly costUsd: string | null
  readonly platformFeeUsd: string | null
  readonly promptTokens: number | null
  readonly completionTokens: number | null
  readonly totalTokens: number | null
  readonly imageTokens: number | null
  readonly imagesGenerated: number | null
  readonly fallbackTriggered: boolean | null
  readonly failureStage: string | null
  readonly errorCode: string | null
  readonly errorCategory: string | null
  readonly errorMessage: string | null
  readonly attemptNo: number | null
  readonly isRetryAttempt: boolean | null
  readonly createdAt: string | null
  readonly tags: Readonly<Record<string, string>>
}

export interface UsageEventsQuery {
  readonly since: string
  readonly until: string
  readonly limit: number
  readonly offset: number
}

/**
 * The gateway's usage endpoints, over plain `fetch`.
 *
 * The `openai` SDK is for completions only; these are Mesh's own routes, read
 * with the same inference key, which can see only its own usage. Every call
 * is timed out and returns a status rather than throwing on 4xx, because the
 * jobs that use it must decide what a 404 means — a row Mesh never had, or one
 * it has not written yet.
 */
@Injectable()
export class MeshUsageClient {
  private readonly apiKey: string | null
  private readonly baseUrl: string

  constructor(config: ConfigService) {
    this.apiKey = config.get<string>('MESH_API_KEY')?.trim() || null
    const base = config.get<string>('MESH_USAGE_BASE_URL')?.trim() || config.get<string>('MESH_BASE_URL')?.trim() || DEFAULT_MESH_BASE_URL
    this.baseUrl = base.replace(/\/+$/, '')
  }

  get configured(): boolean {
    return this.apiKey !== null
  }

  /** `GET /models`: the price list. */
  async models(): Promise<{ status: number; body: unknown }> {
    return this.call('GET', '/models')
  }

  /** `GET /usage/requests/{id}`: Mesh's settled figures for one request. */
  async request(requestId: string): Promise<{ status: number; event: MeshUsageEvent | null }> {
    const { status, body } = await this.call('GET', `/usage/requests/${encodeURIComponent(requestId)}`)
    if (!isRecord(body)) return { status, event: null }
    const event = readRecord(body, 'event')
    const outcome = outcomeOf(readString(body, 'outcome'), event)
    return { status, event: event ? parseUsageEvent(event, outcome) : { ...EMPTY_EVENT, requestId, outcome } }
  }

  /** `POST /usage/events`: a page of Mesh's usage rows. */
  async events(query: UsageEventsQuery): Promise<{ status: number; rows: MeshUsageEvent[] }> {
    const { status, body } = await this.call('POST', '/usage/events', query)
    const list = isRecord(body)
      ? [body.data, body.events, body.items, body.rows].find(Array.isArray)
      : Array.isArray(body)
        ? body
        : undefined
    const rows: MeshUsageEvent[] = []
    for (const entry of list ?? []) if (isRecord(entry)) rows.push(parseUsageEvent(entry, outcomeOf(readString(entry, 'outcome'), entry)))
    return { status, rows }
  }

  /** `POST /usage`: what Mesh says a window cost in total. */
  async summary(query: { readonly since: string; readonly until: string }): Promise<{ status: number; totalCostUsd: string | null }> {
    const { status, body } = await this.call('POST', '/usage', query)
    return { status, totalCostUsd: isRecord(body) ? readDecimalString(body, 'total_cost_usd') : null }
  }

  private async call(method: 'GET' | 'POST', path: string, body?: unknown): Promise<{ status: number; body: unknown }> {
    if (!this.apiKey) throw new Error('MESH_API_KEY is not configured')
    const response = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        Accept: 'application/json',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    const text = await response.text()
    let parsed: unknown = null
    if (text) {
      try {
        parsed = JSON.parse(text) as unknown
      } catch {
        parsed = null
      }
    }
    return { status: response.status, body: parsed }
  }
}

const EMPTY_EVENT: MeshUsageEvent = {
  requestId: null,
  outcome: 'unknown',
  model: null,
  modelRequested: null,
  provider: null,
  httpStatus: null,
  latencyMs: null,
  providerLatencyMs: null,
  platformLatencyMs: null,
  ttftMs: null,
  tokensPerSecond: null,
  costUsd: null,
  platformFeeUsd: null,
  promptTokens: null,
  completionTokens: null,
  totalTokens: null,
  imageTokens: null,
  imagesGenerated: null,
  fallbackTriggered: null,
  failureStage: null,
  errorCode: null,
  errorCategory: null,
  errorMessage: null,
  attemptNo: null,
  isRetryAttempt: null,
  createdAt: null,
  tags: {},
}

const OUTCOMES: ReadonlySet<string> = new Set<MeshOutcome>(['success', 'error', 'rejected', 'pending', 'unknown'])

/**
 * The outcome of a row. The request lookup states it; a usage row only has
 * `status`, which is read as a word or an HTTP code, and a row that says
 * neither is `unknown` rather than assumed successful.
 */
function outcomeOf(stated: string | null, event: JsonRecord | null): MeshOutcome {
  if (stated && OUTCOMES.has(stated)) return stated as MeshOutcome
  if (!event) return 'unknown'
  const status = event.status
  if (typeof status === 'string') {
    const word = status.toLowerCase()
    if (['success', 'succeeded', 'ok', 'completed', 'complete'].includes(word)) return 'success'
    if (['error', 'failed', 'failure'].includes(word)) return 'error'
    if (word === 'rejected') return 'rejected'
    if (word === 'pending') return 'pending'
    const code = Number(word)
    if (Number.isFinite(code)) return outcomeOfCode(code)
    return 'unknown'
  }
  if (typeof status === 'number') return outcomeOfCode(status)
  return 'unknown'
}

function outcomeOfCode(code: number): MeshOutcome {
  if (code >= 200 && code < 300) return 'success'
  if (code === 402 || code === 429) return 'rejected'
  if (code >= 400) return 'error'
  return 'unknown'
}

export function parseUsageEvent(event: JsonRecord, outcome: MeshOutcome): MeshUsageEvent {
  const status = event.status
  const httpStatus = typeof status === 'number' ? status : readInt(event, 'http_status') ?? readInt(event, 'status_code')
  return {
    requestId: readString(event, 'request_id') ?? readString(event, 'id'),
    outcome,
    model: readString(event, 'model'),
    modelRequested: readString(event, 'model_requested'),
    provider: readString(event, 'provider'),
    httpStatus,
    latencyMs: readInt(event, 'latency_ms'),
    providerLatencyMs: readInt(event, 'provider_latency_ms'),
    platformLatencyMs: readInt(event, 'platform_latency_ms'),
    ttftMs: readInt(event, 'ttft_ms'),
    tokensPerSecond: readNumber(event, 'tokens_per_second'),
    costUsd: readDecimalString(event, 'cost_usd'),
    platformFeeUsd: readDecimalString(event, 'platform_fee_usd'),
    promptTokens: readInt(event, 'prompt_tokens') ?? readInt(event, 'input_tokens'),
    completionTokens: readInt(event, 'completion_tokens') ?? readInt(event, 'output_tokens'),
    totalTokens: readInt(event, 'total_tokens'),
    imageTokens: readInt(event, 'image_tokens'),
    imagesGenerated: readInt(event, 'images_generated'),
    fallbackTriggered: readBool(event, 'fallback_triggered') ?? readBool(event, 'routing_fallback'),
    failureStage: readString(event, 'failure_stage'),
    errorCode: readString(event, 'error_code'),
    errorCategory: readString(event, 'error_category'),
    errorMessage: readString(event, 'error_message'),
    attemptNo: readInt(event, 'attempt_no'),
    isRetryAttempt: readBool(event, 'is_retry_attempt'),
    createdAt: readString(event, 'created_at'),
    tags: readStringMap(event, 'tags'),
  }
}
