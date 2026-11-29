import { createHash } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import { Injectable, ServiceUnavailableException } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Prisma } from '@prisma/client'
import OpenAI from 'openai'
import type { ChatCompletion, ChatCompletionCreateParamsNonStreaming } from 'openai/resources/chat/completions'
import type { AiUsageReceipt } from '@venue/shared'
import { isRecord, readInt, readRecord } from '../common/json'
import { AiUsageRecorder, type CallFailure } from './ai-usage-recorder.service'
import type { MeshCallContext } from './mesh-call-context'
import { MeshPricingService, type VideoModel } from './mesh-pricing.service'
import { DEFAULT_MESH_BASE_URL } from './mesh-usage.client'

export type { MeshCallContext } from './mesh-call-context'

/** The answer, and the usage row it was written to (null when tracking was down). */
export interface MeshCompletion {
  readonly response: ChatCompletion
  readonly eventId: string | null
}

/** The request as Mesh takes it: the SDK's parameters plus its own routing tags. */
type MeshChatParams = ChatCompletionCreateParamsNonStreaming & {
  readonly tags: Readonly<Record<string, string>>
}

/**
 * The one client for the model gateway, and the one meter on it.
 *
 * Mesh API is OpenAI-compatible, so every feature that asks a model — the
 * stylist, the drafter — speaks through the same SDK with the same key. Built
 * once here rather than per feature so the key, the base URL and the retry
 * policy are decided in one place: no retries, because every request is paid
 * for and the SDK's own retry would silently double a bill on a flaky gateway.
 *
 * `complete()` is the only way through. It writes a usage row before the
 * request leaves and finishes it when the answer — or the error — comes back,
 * so a call that throws, times out or returns nonsense is still on the bill.
 * The raw client is not exposed: a meter that can be walked around is not a
 * meter.
 */
@Injectable()
export class MeshService {
  /** Null when no key is configured; features then answer 503 with a message the UI shows. */
  private readonly client: OpenAI | null

  constructor(
    private readonly config: ConfigService,
    private readonly recorder: AiUsageRecorder,
    private readonly pricing: MeshPricingService,
  ) {
    const apiKey = config.get<string>('MESH_API_KEY')?.trim()
    this.client = apiKey ? this.buildClient(apiKey, config.get<string>('MESH_BASE_URL')?.trim() || DEFAULT_MESH_BASE_URL) : null
  }

  /** The SDK client. A method so a test can put a fake behind the same meter. */
  protected buildClient(apiKey: string, baseURL: string): OpenAI {
    return new OpenAI({ apiKey, baseURL, timeout: 60_000, maxRetries: 0 })
  }

  /** The model an environment variable names, or the feature's default. */
  model(envKey: string, fallback: string): string {
    return this.config.get<string>(envKey)?.trim() || fallback
  }

  /**
   * Throws the 503 that explains what is missing when there is no key. Features
   * call it first so the answer comes before any work — and before anything
   * would be written down as a request.
   */
  ensureConfigured(feature: string): void {
    this.require(feature)
  }

  private require(feature: string): OpenAI {
    if (!this.client) {
      throw new ServiceUnavailableException(`${feature} is not configured on this server (MESH_API_KEY is missing).`)
    }
    return this.client
  }

  /**
   * One metered chat completion.
   *
   * In order: the row goes in as pending; the request goes out tagged with who
   * and what for, and with a stable anonymous id for the user; the answer's
   * tokens and Mesh's request id finish the row and price it; an error is
   * classified — a timeout, a refusal on 402/429, anything else an error —
   * written down, and rethrown untouched so the feature handles it exactly as
   * before. Nothing here can fail the call except the call itself.
   */
  async complete(ctx: MeshCallContext, params: ChatCompletionCreateParamsNonStreaming): Promise<MeshCompletion> {
    const client = this.require(featureName(ctx))
    const body: MeshChatParams = {
      ...params,
      safety_identifier: anonymousId(ctx.userId),
      tags: {
        feature: ctx.feature,
        purpose: ctx.purpose,
        userId: ctx.userId,
        projectId: ctx.projectId ?? '',
        attempt: String(ctx.attemptNo ?? 1),
      },
    }
    const handle = await this.recorder.begin(ctx, params.model, body, body.tags)

    const started = performance.now()
    try {
      const { data, response } = await client.chat.completions.create(body).withResponse()
      const latencyMs = Math.round(performance.now() - started)
      await this.recorder.succeed(handle, {
        model: data.model || null,
        usage: data.usage,
        latencyMs,
        responseBytes: Buffer.byteLength(JSON.stringify(data)),
        requestId: response.headers.get('x-request-id'),
      })
      return { response: data, eventId: handle.id }
    } catch (cause) {
      await this.recorder.fail(handle, classify(cause, Math.round(performance.now() - started)))
      throw cause
    }
  }

  /**
   * A metered call that is not a chat completion.
   *
   * The matting model behind the mood board scanner is billed per image
   * rather than per token, but it is still money spent on a user's behalf and
   * belongs on the same bill and the same dashboard. This is the door for
   * that: the recorder stays private, so a usage row still cannot be written
   * from outside this module, and the failure path is the same one a chat
   * call takes.
   */
  async meter<T>(ctx: MeshCallContext, model: string, request: unknown, run: () => Promise<T>): Promise<{ result: T; eventId: string | null }> {
    const handle = await this.recorder.begin(ctx, model, request, {
      feature: ctx.feature,
      purpose: ctx.purpose,
      userId: ctx.userId,
    })
    const started = performance.now()
    try {
      const result = await run()
      await this.recorder.succeed(handle, {
        model,
        // No tokens: the row is here to say the call was made and what it took,
        // not to price it by the word.
        usage: null,
        latencyMs: Math.round(performance.now() - started),
        responseBytes: 0,
        requestId: null,
      })
      return { result, eventId: handle.id }
    } catch (cause) {
      await this.recorder.fail(handle, classify(cause, Math.round(performance.now() - started)))
      throw cause
    }
  }

  /** The gateway's list price for one image from a model, or null when it does not say. */
  imagePrice(model: string): Prisma.Decimal | null {
    return this.pricing.imagePrice(model)
  }

  /** Whether the gateway's price list has arrived yet; before it has, nothing about a model is known. */
  get priceListLoaded(): boolean {
    return this.pricing.loaded
  }

  /** What the price list says a video model takes as input, or null when it makes no video. */
  videoModel(model: string): VideoModel | null {
    return this.pricing.videoModel(model)
  }

  /** What a video costs at these settings, with the unit it is billed in. */
  videoPrice(model: string, resolution: string, audio: boolean): { readonly unit: 'per_second' | 'per_video'; readonly usd: Prisma.Decimal } | null {
    return this.pricing.videoPrice(model, resolution, audio)
  }

  /** What a call of this shape would cost at list price, or null when the model is not listed. */
  estimateTokens(model: string, promptTokens: number, completionTokens: number): Prisma.Decimal | null {
    return this.pricing.estimate(model, promptTokens, completionTokens).usd
  }

  /**
   * A metered call that makes pictures.
   *
   * Like `meter()`, but the row is priced: an image model bills per picture
   * and says nothing about tokens, so without this every render would be on
   * the books at nothing. The caller reports how many came back; the price is
   * the gateway's own list figure for the model, and Mesh's confirmed charge
   * replaces it later exactly as it does a token estimate.
   */
  async meterImages<T>(
    ctx: MeshCallContext,
    model: string,
    request: unknown,
    run: () => Promise<{ result: T; images: number; costUsd: Prisma.Decimal | null }>,
  ): Promise<{ result: T; eventId: string | null }> {
    const handle = await this.recorder.begin(ctx, model, request, {
      feature: ctx.feature,
      purpose: ctx.purpose,
      userId: ctx.userId,
    })
    const started = performance.now()
    try {
      const { result, images, costUsd } = await run()
      await this.recorder.succeed(handle, {
        model,
        usage: null,
        costUsd,
        imagesGenerated: images,
        latencyMs: Math.round(performance.now() - started),
        responseBytes: 0,
        requestId: null,
      })
      return { result, eventId: handle.id }
    } catch (cause) {
      await this.recorder.fail(handle, classify(cause, Math.round(performance.now() - started)))
      throw cause
    }
  }

  /**
   * Why an answer is unusable before anyone tries to parse it: it hit the
   * token cap. Thinking models spend the same budget on their hidden reasoning
   * as on the reply, so a cap that looks generous for the JSON alone can leave
   * a few dozen tokens for it — and "not JSON" would then name the symptom,
   * not the cause. Null when the answer finished on its own.
   */
  static truncationOf(response: ChatCompletion): string | null {
    if (response.choices[0]?.finish_reason !== 'length') return null
    const usage: unknown = response.usage
    const completion = isRecord(usage) ? readInt(usage, 'completion_tokens') : null
    const details = isRecord(usage) ? readRecord(usage, 'output_tokens_details') ?? readRecord(usage, 'completion_tokens_details') : null
    const reasoning = details ? readInt(details, 'reasoning_tokens') : null
    const spent = completion === null ? '' : ` after ${completion} completion tokens${reasoning ? `, ${reasoning} of them reasoning` : ''}`
    return `The answer was cut off at the token cap${spent}.`
  }

  /** The answer parsed as nothing usable: still paid for, no longer a success. */
  markInvalidOutput(eventId: string | null, reason: string): Promise<void> {
    return eventId ? this.recorder.markInvalidOutput(eventId, reason) : Promise.resolve()
  }

  /** The receipt for the rows an answer took, for the response payload. */
  receipt(eventIds: readonly (string | null)[]): Promise<AiUsageReceipt | null> {
    return this.recorder.receipt(eventIds.filter((id): id is string => id !== null))
  }
}

function featureName(ctx: MeshCallContext): string {
  return ctx.feature === 'decorate' ? 'Decorate with AI' : ctx.feature === 'cleanup' ? 'Clean with AI' : ctx.feature === 'visualise' ? 'Visualise' : 'AI'
}

/** A stable id for the user that is not the user: Mesh's abuse tooling needs one, our database does not need it there. */
function anonymousId(userId: string): string {
  return createHash('sha256').update(userId).digest('hex').slice(0, 32)
}

/**
 * What kind of failure an SDK error is, for the row. A timeout is its own
 * status because it is the one failure that may still have been billed; a
 * 402 or 429 is a refusal, which is the gateway's decision rather than a
 * fault; everything else is an error.
 */
function classify(cause: unknown, latencyMs: number): CallFailure {
  if (cause instanceof OpenAI.APIConnectionTimeoutError) {
    return { status: 'timeout', httpStatus: null, errorCode: 'timeout', errorCategory: 'connection', errorMessage: cause.message, requestId: null, latencyMs }
  }
  if (cause instanceof OpenAI.APIError) {
    const httpStatus = typeof cause.status === 'number' ? cause.status : null
    return {
      status: httpStatus === 402 || httpStatus === 429 ? 'rejected' : 'error',
      httpStatus,
      errorCode: cause.code ?? null,
      errorCategory: cause.type ?? (cause instanceof OpenAI.APIConnectionError ? 'connection' : null),
      errorMessage: cause.message,
      requestId: cause.requestID ?? cause.headers?.get('x-request-id') ?? null,
      latencyMs,
    }
  }
  return {
    status: 'error',
    httpStatus: null,
    errorCode: null,
    errorCategory: cause instanceof Error ? cause.name : 'unknown',
    errorMessage: cause instanceof Error ? cause.message : String(cause),
    requestId: null,
    latencyMs,
  }
}
