import { useEffect, useState } from 'react'
import { Receipt, TriangleAlert } from 'lucide-react'
import type { AiUsageReceipt as Receipt_ } from '@venue/shared'
import { api } from '../../api/client'
import { formatLatency, formatTokens, formatUsd, shortModel } from '../../utils/aiUsageFormat'

/** Mesh writes its own figure a few seconds after answering; one look, a beat later, usually finds it. */
const SETTLE_AFTER_MS = 8_000

/**
 * What one AI answer cost, on one line under it.
 *
 * "≈" marks a cost estimated from the price list; the component asks once,
 * eight seconds in, whether Mesh has confirmed it and drops the "≈" if so.
 * A failed call gets the same line in red — it was paid for too, which is the
 * whole reason to show it. The attempts are in the tooltip, because a fallback
 * to a second model is the one thing that doubles a bill.
 */
export function AiUsageReceipt({
  receipt,
  failed = false,
  className = '',
}: {
  readonly receipt: Receipt_ | null
  readonly failed?: boolean
  readonly className?: string
}): React.JSX.Element | null {
  const [settled, setSettled] = useState<string | null>(null)

  useEffect(() => {
    setSettled(null)
    // Only a single-attempt receipt can be settled by one row's figure.
    if (!receipt || receipt.costSource !== 'estimate' || receipt.attempts.length !== 1) return
    const eventId = receipt.eventId
    const timer = window.setTimeout(() => {
      api
        .aiUsageEvent(eventId)
        .then((event) => {
          if (event.costSource === 'mesh' && event.costUsd !== null) setSettled(event.costUsd)
        })
        .catch(() => {
          // The estimate stands; nothing to say.
        })
    }, SETTLE_AFTER_MS)
    return () => window.clearTimeout(timer)
  }, [receipt])

  if (!receipt) return null
  const bad = failed || (receipt.status !== 'success' && receipt.status !== 'pending')
  const cost = settled ?? receipt.costUsd
  const approximate = cost === null
  const shown = cost ?? receipt.estimatedCostUsd
  const attempts = receipt.attempts
    .map(
      (attempt) =>
        `Attempt ${attempt.attemptNo}: ${shortModel(attempt.model)} · ${attempt.status} · ${formatTokens(attempt.totalTokens)} tokens · est. ${formatUsd(attempt.estimatedCostUsd)}`,
    )
    .join('\n')

  return (
    <p
      title={`${attempts}${approximate ? '\n≈ estimated from the price list until Mesh confirms the charge' : ''}`}
      className={`flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-mono text-[10.5px] ${bad ? 'text-red-300' : 'text-slate-500'} ${className}`}
    >
      {bad ? <TriangleAlert size={11} className="shrink-0" /> : <Receipt size={11} className="shrink-0" />}
      <span>{shortModel(receipt.model)}</span>
      <span aria-hidden="true">·</span>
      <span>{formatTokens(receipt.totalTokens)} tokens</span>
      <span aria-hidden="true">·</span>
      <span>{formatUsd(shown, approximate)}</span>
      <span aria-hidden="true">·</span>
      <span>{formatLatency(receipt.latencyMs)}</span>
      {receipt.attempts.length > 1 ? <span className="text-amber-300/80">· {receipt.attempts.length} attempts</span> : null}
      {bad ? <span>· {receipt.status.replace('_', ' ')}</span> : null}
    </p>
  )
}
