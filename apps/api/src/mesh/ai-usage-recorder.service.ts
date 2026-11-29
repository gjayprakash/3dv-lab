import { Injectable, Logger } from '@nestjs/common'
import { Prisma, type AiUsageEvent } from '@prisma/client'
import type { AiCostSource, AiFeature, AiUsageReceipt, AiUsageStatus } from '@venue/shared'
import { isRecord, readInt, readRecord } from '../common/json'
import { PrismaService } from '../prisma/prisma.service'
import type { MeshCallContext } from './mesh-call-context'
import { MeshPricingService, type CostEstimate } from './mesh-pricing.service'
import type { MeshOutcome, MeshUsageEvent } from './mesh-usage.client'

/** `errorMessage` is for a glance at a table, not a log; anything longer is noise there. */
const MESSAGE_LIMIT = 500
const ZERO = new Prisma.Decimal(0)

/**
 * The row a call is being written to. `id` is null when the insert itself
 * failed — the call still runs, and every later write is skipped — so nothing
 * downstream ever has to check whether tracking is healthy.
 */
export interface EventHandle {
  readonly id: string | null
  readonly ctx: MeshCallContext
  readonly modelRequested: string
  readonly createdAt: Date
}

export interface CallOutcome {
  readonly model: string | null
  /** The response's `usage` as it came, read defensively here. */
  readonly usage: unknown
  /**
   * The cost when the caller already knows it — an image billed per picture
   * at the provider's list price. Given, it replaces the token estimate; it
   * is still an estimate until Mesh confirms it, so `costSource` is unchanged.
   */
  readonly costUsd?: Prisma.Decimal | null
  readonly imagesGenerated?: number | null
  readonly latencyMs: number
  readonly responseBytes: number
  readonly requestId: string | null
}

export interface CallFailure {
  readonly status: 'error' | 'rejected' | 'timeout'
  readonly httpStatus: number | null
  readonly errorCode: string | null
  readonly errorCategory: string | null
  readonly errorMessage: string | null
  readonly requestId: string | null
  readonly latencyMs: number
}

interface Tokens {
  readonly prompt: number | null
  readonly completion: number | null
  readonly total: number | null
  readonly cached: number | null
  readonly image: number | null
  readonly reasoning: number | null
}

interface DailyKey {
  readonly userId: string
  /** UTC calendar day, `YYYY-MM-DD`. */
  readonly day: string
  readonly feature: AiFeature
  readonly model: string
}

/** What one event adds to its day's row; every field defaults to nothing. */
interface RollupDelta {
  readonly requests?: number
  readonly succeeded?: number
  readonly failed?: number
  readonly promptTokens?: number
  readonly completionTokens?: number
  readonly totalTokens?: number
  readonly imageTokens?: number
  readonly costUsd?: Prisma.Decimal
  readonly platformFeeUsd?: Prisma.Decimal
  readonly estimatedCostUsd?: Prisma.Decimal
  readonly latencyMs?: number
}

const NO_TOKENS: Tokens = { prompt: null, completion: null, total: null, cached: null, image: null, reasoning: null }

/**
 * Every write the usage tables see, in one place, all best-effort.
 *
 * A call is recorded in two writes — a pending row before it leaves, and the
 * outcome when it returns — so a process that dies mid-call still leaves a
 * row for the sweeper to close. Each write is wrapped so a database hiccup is
 * a warning in the log and never a failed feature: the model's answer has
 * already been paid for by the time most of these run.
 *
 * Day rows are kept current here too, by one upsert per event, so the
 * dashboard reads a few hundred rows instead of every call ever made. The
 * estimate goes into the day's `costUsd` as well as its `estimatedCostUsd`,
 * and when Mesh's figure lands only the difference moves — which is why a
 * settlement is a delta, never a recount.
 */
@Injectable()
export class AiUsageRecorder {
  private readonly logger = new Logger(AiUsageRecorder.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly pricing: MeshPricingService,
  ) {}

  /** Inserts the pending row. Never throws: a null id means "untracked, carry on". */
  async begin(ctx: MeshCallContext, modelRequested: string, body: unknown, tags: Readonly<Record<string, string>>): Promise<EventHandle> {
    const createdAt = new Date()
    const handle = { ctx, modelRequested, createdAt }
    try {
      const row = await this.prisma.aiUsageEvent.create({
        data: {
          userId: ctx.userId,
          projectId: ctx.projectId ?? null,
          sessionId: ctx.sessionId ?? null,
          feature: ctx.feature,
          purpose: ctx.purpose,
          modelRequested,
          attemptNo: ctx.attemptNo ?? 1,
          isRetry: ctx.isRetry ?? false,
          requestBytes: Buffer.byteLength(JSON.stringify(body)),
          imageCount: countImages(body),
          tags: tags as Prisma.InputJsonValue,
          createdAt,
        },
        select: { id: true },
      })
      return { ...handle, id: row.id }
    } catch (cause) {
      this.warn('begin', cause)
      return { ...handle, id: null }
    }
  }

  /** The call came back: tokens, the estimate, the day's row, the project's total. */
  async succeed(handle: EventHandle, outcome: CallOutcome): Promise<void> {
    const model = outcome.model ?? handle.modelRequested
    const tokens = readTokens(outcome.usage)
    const estimate: CostEstimate =
      outcome.costUsd === undefined || outcome.costUsd === null
        ? this.pricing.estimate(model, tokens.prompt, tokens.completion)
        : { usd: outcome.costUsd, snapshot: null }
    const completedAt = new Date()

    if (handle.id) {
      await this.update(handle.id, {
        model,
        requestId: outcome.requestId,
        promptTokens: tokens.prompt,
        completionTokens: tokens.completion,
        totalTokens: tokens.total,
        cachedTokens: tokens.cached,
        imageTokens: tokens.image,
        reasoningTokens: tokens.reasoning,
        latencyMs: outcome.latencyMs,
        responseBytes: outcome.responseBytes,
        ...(outcome.imagesGenerated === undefined ? {} : { imagesGenerated: outcome.imagesGenerated }),
        estimatedCostUsd: estimate.usd,
        pricingSnapshot: estimate.snapshot === null ? Prisma.JsonNull : { ...estimate.snapshot },
        status: 'success',
        completedAt,
      })
    }
    await this.rollup(keyOf(handle, model), {
      requests: 1,
      succeeded: 1,
      promptTokens: tokens.prompt ?? 0,
      completionTokens: tokens.completion ?? 0,
      totalTokens: tokens.total ?? 0,
      imageTokens: tokens.image ?? 0,
      costUsd: estimate.usd ?? ZERO,
      estimatedCostUsd: estimate.usd ?? ZERO,
      latencyMs: outcome.latencyMs,
    })
    await this.chargeProject(handle.ctx.projectId ?? null, 1, estimate.usd ?? ZERO)
  }

  /** The call failed, timed out or was refused; still a request, still a row. */
  async fail(handle: EventHandle, failure: CallFailure): Promise<void> {
    if (handle.id) {
      await this.update(handle.id, {
        requestId: failure.requestId,
        status: failure.status,
        httpStatus: failure.httpStatus,
        errorCode: failure.errorCode,
        errorCategory: failure.errorCategory,
        errorMessage: truncate(failure.errorMessage),
        latencyMs: failure.latencyMs,
        completedAt: new Date(),
      })
    }
    await this.rollup(keyOf(handle, handle.modelRequested), { requests: 1, failed: 1, latencyMs: failure.latencyMs })
    await this.chargeProject(handle.ctx.projectId ?? null, 1, ZERO)
  }

  /**
   * The model answered, but not with anything usable. The row stays a paid
   * success in tokens and cost, and moves from the day's succeeded to failed.
   */
  async markInvalidOutput(eventId: string, reason: string): Promise<void> {
    try {
      const row = await this.prisma.aiUsageEvent.findUnique({ where: { id: eventId } })
      if (!row) return
      // Decided before the write: the day row only moves for a counted success.
      const wasSuccess = row.status === 'success'
      await this.prisma.aiUsageEvent.update({
        where: { id: eventId },
        data: { status: 'invalid_output', errorCategory: 'invalid_output', errorMessage: truncate(reason) },
      })
      if (wasSuccess) await this.rollup(keyOfRow(row), { succeeded: -1, failed: 1 })
    } catch (cause) {
      this.warn('markInvalidOutput', cause)
    }
  }

  /**
   * Mesh's figures for a row we wrote. The cost already counted for it — the
   * estimate, or an earlier figure from Mesh — is replaced by moving the
   * difference through the day's row and the project, so the totals stay
   * right whichever order the jobs run in.
   */
  async settle(row: AiUsageEvent, mesh: MeshUsageEvent): Promise<void> {
    try {
      const counted = row.costSource === 'mesh' ? row.costUsd ?? ZERO : row.estimatedCostUsd ?? ZERO
      const confirmed = mesh.costUsd !== null
      const cost = confirmed ? new Prisma.Decimal(mesh.costUsd as string) : counted
      const fee = mesh.platformFeeUsd === null ? row.platformFeeUsd ?? ZERO : new Prisma.Decimal(mesh.platformFeeUsd)
      const costDelta = cost.sub(counted)
      const feeDelta = fee.sub(row.platformFeeUsd ?? ZERO)

      await this.prisma.aiUsageEvent.update({
        where: { id: row.id },
        data: {
          costUsd: confirmed ? cost : row.costUsd,
          platformFeeUsd: fee,
          costSource: confirmed ? 'mesh' : 'estimate_final',
          provider: mesh.provider ?? row.provider,
          providerLatencyMs: mesh.providerLatencyMs ?? row.providerLatencyMs,
          platformLatencyMs: mesh.platformLatencyMs ?? row.platformLatencyMs,
          ttftMs: mesh.ttftMs ?? row.ttftMs,
          tokensPerSecond: mesh.tokensPerSecond ?? row.tokensPerSecond,
          fallbackTriggered: mesh.fallbackTriggered ?? row.fallbackTriggered,
          failureStage: mesh.failureStage ?? row.failureStage,
          imageTokens: mesh.imageTokens ?? row.imageTokens,
          imagesGenerated: mesh.imagesGenerated ?? row.imagesGenerated,
          // Ours are what the SDK told us at the time; Mesh's fill the gaps.
          errorCode: row.errorCode ?? mesh.errorCode,
          errorCategory: row.errorCategory ?? mesh.errorCategory,
          errorMessage: row.errorMessage ?? truncate(mesh.errorMessage),
        },
      })
      if (!costDelta.isZero() || !feeDelta.isZero()) {
        await this.rollup(keyOfRow(row), { costUsd: costDelta, platformFeeUsd: feeDelta })
        await this.chargeProject(row.projectId, 0, costDelta)
      }
    } catch (cause) {
      this.warn('settle', cause)
    }
  }

  /** Mesh has nothing to confirm this row against; the estimate is the figure. */
  async markFinal(eventId: string): Promise<void> {
    try {
      await this.prisma.aiUsageEvent.update({ where: { id: eventId }, data: { costSource: 'estimate_final' } })
    } catch (cause) {
      this.warn('markFinal', cause)
    }
  }

  async bumpEnrichAttempts(eventId: string): Promise<void> {
    try {
      await this.prisma.aiUsageEvent.update({ where: { id: eventId }, data: { enrichAttempts: { increment: 1 } } })
    } catch (cause) {
      this.warn('bumpEnrichAttempts', cause)
    }
  }

  /**
   * A row Mesh has that we never wrote — a call from another deployment on
   * the same key, or one whose insert failed. Filed under the user the tags
   * name, as `unknown`, so the bill still adds up to Mesh's.
   */
  async recordReconciled(userId: string, mesh: MeshUsageEvent): Promise<void> {
    const status = statusOfOutcome(mesh.outcome)
    if (!status) return
    const createdAt = mesh.createdAt ? new Date(mesh.createdAt) : new Date()
    const model = mesh.model ?? mesh.modelRequested ?? 'unknown'
    const cost = mesh.costUsd === null ? ZERO : new Prisma.Decimal(mesh.costUsd)
    const fee = mesh.platformFeeUsd === null ? ZERO : new Prisma.Decimal(mesh.platformFeeUsd)
    try {
      await this.prisma.aiUsageEvent.create({
        data: {
          userId,
          requestId: mesh.requestId,
          createdAt: Number.isNaN(createdAt.getTime()) ? new Date() : createdAt,
          completedAt: new Date(),
          feature: 'unknown',
          purpose: 'reconciled',
          modelRequested: mesh.modelRequested ?? model,
          model,
          provider: mesh.provider,
          attemptNo: mesh.attemptNo ?? 1,
          isRetry: mesh.isRetryAttempt ?? false,
          fallbackTriggered: mesh.fallbackTriggered,
          promptTokens: mesh.promptTokens,
          completionTokens: mesh.completionTokens,
          totalTokens: mesh.totalTokens,
          imageTokens: mesh.imageTokens,
          imagesGenerated: mesh.imagesGenerated,
          costUsd: cost,
          platformFeeUsd: fee,
          costSource: 'mesh',
          latencyMs: mesh.latencyMs,
          providerLatencyMs: mesh.providerLatencyMs,
          platformLatencyMs: mesh.platformLatencyMs,
          ttftMs: mesh.ttftMs,
          tokensPerSecond: mesh.tokensPerSecond,
          status,
          httpStatus: mesh.httpStatus,
          errorCode: mesh.errorCode,
          errorCategory: mesh.errorCategory,
          errorMessage: truncate(mesh.errorMessage),
          failureStage: mesh.failureStage,
          tags: mesh.tags as Prisma.InputJsonValue,
        },
      })
    } catch (cause) {
      this.warn('recordReconciled', cause)
      return
    }
    await this.rollup(
      { userId, day: dayOf(createdAt), feature: 'unknown', model },
      {
        requests: 1,
        succeeded: status === 'success' ? 1 : 0,
        failed: status === 'success' ? 0 : 1,
        promptTokens: mesh.promptTokens ?? 0,
        completionTokens: mesh.completionTokens ?? 0,
        totalTokens: mesh.totalTokens ?? 0,
        imageTokens: mesh.imageTokens ?? 0,
        costUsd: cost,
        platformFeeUsd: fee,
        latencyMs: mesh.latencyMs ?? 0,
      },
    )
  }

  /**
   * The receipt for one answer: every attempt it took, summed. Null when none
   * of the rows exist — tracking was down — rather than a receipt of zeros
   * that would read as "free".
   */
  async receipt(eventIds: readonly string[]): Promise<AiUsageReceipt | null> {
    if (eventIds.length === 0) return null
    let rows: AiUsageEvent[]
    try {
      rows = await this.prisma.aiUsageEvent.findMany({
        where: { id: { in: [...eventIds] } },
        orderBy: [{ createdAt: 'asc' }, { attemptNo: 'asc' }],
      })
    } catch (cause) {
      this.warn('receipt', cause)
      return null
    }
    const last = rows[rows.length - 1]
    if (!last) return null

    const sum = (pick: (row: AiUsageEvent) => number | null): number => rows.reduce((total, row) => total + (pick(row) ?? 0), 0)
    const estimates = rows.map((row) => row.estimatedCostUsd).filter((value): value is Prisma.Decimal => value !== null)
    const costs = rows.map((row) => row.costUsd)
    const settled = costs.every((value): value is Prisma.Decimal => value !== null)
    const costSource: AiCostSource = rows.every((row) => row.costSource === 'mesh')
      ? 'mesh'
      : rows.every((row) => row.costSource === 'estimate_final')
        ? 'estimate_final'
        : 'estimate'

    return {
      eventId: last.id,
      feature: last.feature,
      model: last.model ?? last.modelRequested,
      promptTokens: sum((row) => row.promptTokens),
      completionTokens: sum((row) => row.completionTokens),
      totalTokens: sum((row) => row.totalTokens),
      latencyMs: sum((row) => row.latencyMs),
      estimatedCostUsd: estimates.length > 0 ? estimates.reduce((total, value) => total.add(value), ZERO).toString() : null,
      costUsd: settled && costs.length > 0 ? costs.reduce((total, value) => total.add(value), ZERO).toString() : null,
      costSource,
      status: last.status,
      attempts: rows.map((row) => ({
        attemptNo: row.attemptNo,
        model: row.model ?? row.modelRequested,
        status: row.status,
        totalTokens: row.totalTokens ?? 0,
        estimatedCostUsd: row.estimatedCostUsd?.toString() ?? null,
      })),
    }
  }

  /**
   * One event's contribution to its day, as a single upsert so two calls
   * finishing together cannot lose each other's increment. `latencyMaxMs`
   * needs `GREATEST`, which is why this is SQL rather than Prisma's upsert.
   */
  async rollup(key: DailyKey, delta: RollupDelta): Promise<void> {
    try {
      const cost = (delta.costUsd ?? ZERO).toString()
      const fee = (delta.platformFeeUsd ?? ZERO).toString()
      const estimate = (delta.estimatedCostUsd ?? ZERO).toString()
      const latency = delta.latencyMs ?? 0
      await this.prisma.$executeRaw`
        INSERT INTO "ai_usage_daily" (
          "id", "userId", "day", "feature", "model",
          "requests", "succeeded", "failed",
          "promptTokens", "completionTokens", "totalTokens", "imageTokens",
          "costUsd", "platformFeeUsd", "estimatedCostUsd",
          "latencySumMs", "latencyMaxMs", "updatedAt"
        ) VALUES (
          gen_random_uuid(), ${key.userId}::uuid, ${key.day}::date, ${key.feature}::"AiFeature", ${key.model},
          ${delta.requests ?? 0}::int, ${delta.succeeded ?? 0}::int, ${delta.failed ?? 0}::int,
          ${delta.promptTokens ?? 0}::int, ${delta.completionTokens ?? 0}::int, ${delta.totalTokens ?? 0}::int, ${delta.imageTokens ?? 0}::int,
          ${cost}::numeric, ${fee}::numeric, ${estimate}::numeric,
          ${latency}::bigint, ${latency}::int, now()
        )
        ON CONFLICT ("userId", "day", "feature", "model") DO UPDATE SET
          "requests" = "ai_usage_daily"."requests" + EXCLUDED."requests",
          "succeeded" = "ai_usage_daily"."succeeded" + EXCLUDED."succeeded",
          "failed" = "ai_usage_daily"."failed" + EXCLUDED."failed",
          "promptTokens" = "ai_usage_daily"."promptTokens" + EXCLUDED."promptTokens",
          "completionTokens" = "ai_usage_daily"."completionTokens" + EXCLUDED."completionTokens",
          "totalTokens" = "ai_usage_daily"."totalTokens" + EXCLUDED."totalTokens",
          "imageTokens" = "ai_usage_daily"."imageTokens" + EXCLUDED."imageTokens",
          "costUsd" = "ai_usage_daily"."costUsd" + EXCLUDED."costUsd",
          "platformFeeUsd" = "ai_usage_daily"."platformFeeUsd" + EXCLUDED."platformFeeUsd",
          "estimatedCostUsd" = "ai_usage_daily"."estimatedCostUsd" + EXCLUDED."estimatedCostUsd",
          "latencySumMs" = "ai_usage_daily"."latencySumMs" + EXCLUDED."latencySumMs",
          "latencyMaxMs" = GREATEST("ai_usage_daily"."latencyMaxMs", EXCLUDED."latencyMaxMs"),
          "updatedAt" = now()`
    } catch (cause) {
      this.warn('rollup', cause)
    }
  }

  /** `updateMany` so a project deleted mid-call is a no-op, not an error. */
  private async chargeProject(projectId: string | null, requests: number, costDelta: Prisma.Decimal): Promise<void> {
    if (!projectId || (requests === 0 && costDelta.isZero())) return
    try {
      await this.prisma.project.updateMany({
        where: { id: projectId },
        data: { aiRequests: { increment: requests }, aiCostUsd: { increment: costDelta } },
      })
    } catch (cause) {
      this.warn('chargeProject', cause)
    }
  }

  /**
   * The outcome write. Mesh occasionally replays a request id; the unique
   * index then refuses the row, and the row is written again without the id
   * rather than losing its tokens and status over a duplicate label.
   */
  private async update(id: string, data: Prisma.AiUsageEventUncheckedUpdateInput): Promise<void> {
    try {
      await this.prisma.aiUsageEvent.update({ where: { id }, data })
    } catch (cause) {
      if (cause instanceof Prisma.PrismaClientKnownRequestError && cause.code === 'P2002' && data.requestId) {
        this.logger.warn(`request id ${String(data.requestId)} already recorded; keeping the row without it`)
        await this.update(id, { ...data, requestId: null })
        return
      }
      this.warn('update', cause)
    }
  }

  private warn(step: string, cause: unknown): void {
    this.logger.warn(`usage ${step}: ${cause instanceof Error ? cause.message : String(cause)}`)
  }
}

/** UTC calendar day of a moment, as the daily table keys it. */
export function dayOf(date: Date): string {
  return date.toISOString().slice(0, 10)
}

function keyOf(handle: EventHandle, model: string): DailyKey {
  return { userId: handle.ctx.userId, day: dayOf(handle.createdAt), feature: handle.ctx.feature, model }
}

/** The day row an existing event was rolled into: its model once known, else the one asked for. */
export function keyOfRow(row: AiUsageEvent): DailyKey {
  return { userId: row.userId, day: dayOf(row.createdAt), feature: row.feature, model: row.model ?? row.modelRequested }
}

function statusOfOutcome(outcome: MeshOutcome): AiUsageStatus | null {
  if (outcome === 'success') return 'success'
  if (outcome === 'error') return 'error'
  if (outcome === 'rejected') return 'rejected'
  return null
}

function truncate(message: string | null): string | null {
  return message === null ? null : message.slice(0, MESSAGE_LIMIT)
}

/**
 * Tokens out of a response's `usage`, under either naming — the SDK's
 * `prompt_tokens_details` or Mesh's `input_tokens_details` — every path guarded.
 */
function readTokens(usage: unknown): Tokens {
  if (!isRecord(usage)) return NO_TOKENS
  const input = readRecord(usage, 'input_tokens_details') ?? readRecord(usage, 'prompt_tokens_details')
  const output = readRecord(usage, 'output_tokens_details') ?? readRecord(usage, 'completion_tokens_details')
  const prompt = readInt(usage, 'prompt_tokens') ?? readInt(usage, 'input_tokens')
  const completion = readInt(usage, 'completion_tokens') ?? readInt(usage, 'output_tokens')
  const total = readInt(usage, 'total_tokens') ?? (prompt !== null || completion !== null ? (prompt ?? 0) + (completion ?? 0) : null)
  return {
    prompt,
    completion,
    total,
    cached: input ? readInt(input, 'cached_tokens') : null,
    image: input ? readInt(input, 'image_tokens') : null,
    reasoning: output ? readInt(output, 'reasoning_tokens') : null,
  }
}

/** `image_url` parts in the request's messages, however the content is nested. */
function countImages(body: unknown): number {
  if (!isRecord(body) || !Array.isArray(body.messages)) return 0
  let count = 0
  for (const message of body.messages) {
    if (!isRecord(message) || !Array.isArray(message.content)) continue
    for (const part of message.content) if (isRecord(part) && part.type === 'image_url') count += 1
  }
  return count
}
