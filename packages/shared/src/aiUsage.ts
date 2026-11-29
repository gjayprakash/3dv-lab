/**
 * AI usage, as the API reports it.
 *
 * Every model call the API makes is one event; the studio shows a receipt for
 * each answer, a running total for the tab, and a dashboard by day. Money
 * crosses the wire as decimal strings, never numbers: a cost is added up and
 * reconciled against a bill, and a float that drifts in the eighth place is a
 * figure that cannot be reconciled.
 */

/** The feature a call belonged to; `unknown` is a Mesh row we never saw leave. */
export type AiFeature = 'decorate' | 'cleanup' | 'scan' | 'tour' | 'visualise' | 'unknown'

export type AiUsageStatus = 'pending' | 'success' | 'error' | 'rejected' | 'timeout' | 'invalid_output'

/**
 * Where a cost figure came from: our estimate from the price list, Mesh's
 * confirmed charge, or the estimate kept for good because Mesh had nothing to
 * confirm it against.
 */
export type AiCostSource = 'estimate' | 'mesh' | 'estimate_final'

export const AI_FEATURES: readonly AiFeature[] = ['decorate', 'cleanup', 'scan', 'tour', 'visualise', 'unknown']
export const AI_USAGE_STATUSES: readonly AiUsageStatus[] = ['pending', 'success', 'error', 'rejected', 'timeout', 'invalid_output']

/** One model call inside an answer; an answer that fell back to a second model has two. */
export interface AiUsageReceiptAttempt {
  readonly attemptNo: number
  readonly model: string
  readonly status: AiUsageStatus
  readonly totalTokens: number
  readonly estimatedCostUsd: string | null
}

/**
 * What one AI answer cost, attached to the answer itself.
 *
 * Summed over the attempts it took; `eventId` is the last attempt's, which is
 * the one whose cost is still settling when `costSource` is `estimate`.
 */
export interface AiUsageReceipt {
  readonly eventId: string
  readonly feature: AiFeature
  readonly model: string
  readonly promptTokens: number
  readonly completionTokens: number
  readonly totalTokens: number
  readonly latencyMs: number
  readonly estimatedCostUsd: string | null
  /** Mesh's confirmed charge, once every attempt has one. */
  readonly costUsd: string | null
  readonly costSource: AiCostSource
  readonly status: AiUsageStatus
  readonly attempts: readonly AiUsageReceiptAttempt[]
}

/** Totals for a window, with the equal window before it for the deltas. */
export interface AiUsageSummary {
  readonly from: string
  readonly to: string
  readonly requests: number
  readonly succeeded: number
  readonly failed: number
  readonly promptTokens: number
  readonly completionTokens: number
  readonly totalTokens: number
  readonly costUsd: string
  readonly estimatedCostUsd: string
  readonly avgLatencyMs: number
  readonly previous: Omit<AiUsageSummary, 'previous'> | null
}

/** One bar segment: a day and a group (feature or model). */
export interface AiUsageDailyPoint {
  /** UTC calendar day, `YYYY-MM-DD`. */
  readonly day: string
  readonly group: string
  readonly requests: number
  readonly failed: number
  readonly totalTokens: number
  readonly costUsd: string
}

export interface AiUsageBreakdownRow {
  /** The feature or the model, per the `by` the caller asked for. */
  readonly key: string
  readonly requests: number
  readonly failed: number
  readonly promptTokens: number
  readonly completionTokens: number
  readonly costUsd: string
  readonly avgLatencyMs: number
  readonly maxLatencyMs: number
}

export interface AiUsageProjectRow {
  readonly projectId: string
  /** Null once the project has been deleted; its spend still happened. */
  readonly projectName: string | null
  readonly requests: number
  readonly costUsd: string
}

/** An event as listed: everything but the tags and the pricing snapshot. */
export interface AiUsageEventSummary {
  readonly id: string
  readonly requestId: string | null
  readonly createdAt: string
  readonly completedAt: string | null
  readonly projectId: string | null
  readonly sessionId: string | null
  readonly feature: AiFeature
  readonly purpose: string
  readonly modelRequested: string
  readonly model: string | null
  readonly provider: string | null
  readonly attemptNo: number
  readonly isRetry: boolean
  readonly fallbackTriggered: boolean | null
  readonly promptTokens: number | null
  readonly completionTokens: number | null
  readonly totalTokens: number | null
  readonly cachedTokens: number | null
  readonly imageTokens: number | null
  readonly reasoningTokens: number | null
  readonly costUsd: string | null
  readonly platformFeeUsd: string | null
  readonly estimatedCostUsd: string | null
  readonly costSource: AiCostSource
  readonly latencyMs: number | null
  readonly providerLatencyMs: number | null
  readonly ttftMs: number | null
  readonly status: AiUsageStatus
  readonly httpStatus: number | null
  readonly errorCode: string | null
  readonly errorCategory: string | null
  readonly errorMessage: string | null
  readonly failureStage: string | null
  readonly imageCount: number
}

export interface AiUsageEventPage {
  readonly items: readonly AiUsageEventSummary[]
  /** Opaque; pass back to fetch the next page, null at the end. */
  readonly nextCursor: string | null
}

/** Everything one browser tab has asked of the models. */
export interface AiUsageSessionSummary {
  readonly sessionId: string
  readonly requests: number
  readonly failed: number
  readonly totalTokens: number
  readonly costUsd: string
  readonly estimatedCostUsd: string
  readonly items: readonly AiUsageEventSummary[]
}

export type AiUsageGroupBy = 'feature' | 'model'
