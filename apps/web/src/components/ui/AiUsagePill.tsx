import { useEffect, useRef, useState } from 'react'
import { ChevronDown, Sparkles } from 'lucide-react'
import type { AiUsageSessionSummary } from '@venue/shared'
import { Link } from 'react-router-dom'
import { api, sessionId } from '../../api/client'
import { useAiUsageStore } from '../../store/useAiUsageStore'
import { formatLatency, formatTokens, formatUsd, formatWhen, shortModel } from '../../utils/aiUsageFormat'

/**
 * What this tab has spent, refreshed each time a call finishes.
 *
 * Read from the API rather than added up in the browser, so it matches the
 * dashboard exactly, including calls that failed and calls a second attempt
 * doubled. "This session" is this tab: the id the client sends with every
 * request. Shared, because the desktop header shows it as a pill and the
 * phone's overflow menu shows the same numbers as a row.
 */
export function useAiSessionSummary(): AiUsageSessionSummary | null {
  const version = useAiUsageStore((state) => state.version)
  const [summary, setSummary] = useState<AiUsageSessionSummary | null>(null)

  useEffect(() => {
    let cancelled = false
    api
      .aiUsageSession(sessionId)
      .then((next) => {
        if (!cancelled) setSummary(next)
      })
      .catch(() => {
        // The header must never fail over a receipt; the total just stays as it was.
      })
    return () => {
      cancelled = true
    }
  }, [version])

  return summary
}

/** True when any call in the summary is still priced from our own estimate. */
export function isEstimated(summary: AiUsageSessionSummary): boolean {
  return summary.items.some((item) => item.costSource === 'estimate')
}

/** "AI this session · 3 calls · $0.02", and the calls behind it on click. */
export function AiUsagePill(): React.JSX.Element | null {
  const summary = useAiSessionSummary()
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent): void => {
      if (root.current && !root.current.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  if (!summary) return null
  const estimated = isEstimated(summary)

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-haspopup="dialog"
        title="What the models have been asked in this tab"
        className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] transition-colors ${
          summary.failed > 0 ? 'border-red-500/40 text-red-200 hover:bg-red-500/10' : 'border-ink-700 text-slate-400 hover:border-amber-400/40 hover:text-slate-200'
        }`}
      >
        <Sparkles size={11} className="text-amber-400" />
        AI this session · {summary.requests} call{summary.requests === 1 ? '' : 's'} · {formatUsd(summary.costUsd, estimated)}
        <ChevronDown size={11} className={`transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
      </button>

      {open ? (
        <div
          role="dialog"
          aria-label="AI calls this session"
          className="anim-pop absolute top-full right-0 z-40 mt-2 w-[min(40rem,90vw)] overflow-hidden rounded-xl border border-ink-700 bg-ink-900 shadow-2xl"
        >
          <div className="flex items-center justify-between gap-3 border-b border-ink-700 px-3.5 py-2.5">
            <p className="text-[12px] text-slate-300">
              <span className="font-semibold text-slate-100">{summary.requests}</span> calls ·{' '}
              <span className="text-red-300">{summary.failed}</span> failed ·{' '}
              <span className="text-slate-100">{formatTokens(summary.totalTokens)}</span> tokens ·{' '}
              <span className="text-slate-100">{formatUsd(summary.costUsd, estimated)}</span>
            </p>
            <Link to="/usage" onClick={() => setOpen(false)} className="text-[11.5px] text-amber-300 hover:underline">
              Usage dashboard
            </Link>
          </div>
          {summary.items.length === 0 ? (
            <p className="px-3.5 py-4 text-[12px] text-slate-500">No calls yet in this tab.</p>
          ) : (
            <div className="max-h-72 overflow-y-auto">
              <table className="w-full text-left text-[11px]">
                <thead className="sticky top-0 bg-ink-900 text-[10px] tracking-wide text-slate-500 uppercase">
                  <tr>
                    <th className="px-3 py-1.5 font-medium">Time</th>
                    <th className="px-2 py-1.5 font-medium">Feature</th>
                    <th className="px-2 py-1.5 font-medium">Model</th>
                    <th className="px-2 py-1.5 text-right font-medium">Tokens</th>
                    <th className="px-2 py-1.5 text-right font-medium">Cost</th>
                    <th className="px-2 py-1.5 font-medium">Status</th>
                    <th className="px-3 py-1.5 text-right font-medium">Latency</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.items.map((item) => {
                    const failed = item.status !== 'success' && item.status !== 'pending'
                    return (
                      <tr key={item.id} className={`border-t border-ink-800 ${failed ? 'text-red-300' : 'text-slate-300'}`}>
                        <td className="px-3 py-1.5 whitespace-nowrap text-slate-500">{formatWhen(item.createdAt)}</td>
                        <td className="px-2 py-1.5">{item.feature}</td>
                        <td className="px-2 py-1.5 font-mono">{shortModel(item.model ?? item.modelRequested)}</td>
                        <td className="px-2 py-1.5 text-right font-mono">{formatTokens(item.totalTokens)}</td>
                        <td className="px-2 py-1.5 text-right font-mono">
                          {formatUsd(item.costUsd ?? item.estimatedCostUsd, item.costUsd === null)}
                        </td>
                        <td className="px-2 py-1.5">{item.status.replace('_', ' ')}</td>
                        <td className="px-3 py-1.5 text-right font-mono">{formatLatency(item.latencyMs)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
          {estimated ? (
            <p className="border-t border-ink-700 px-3.5 py-2 text-[10.5px] text-slate-500">≈ estimated from the price list until Mesh confirms the charge.</p>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
