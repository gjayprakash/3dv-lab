/**
 * How money, tokens and time read on a receipt.
 *
 * Costs are decimal strings from the API and stay strings until the last
 * moment; the precision shown follows the size, because "$0.00" for a call
 * that cost four tenths of a cent tells the reader it was free.
 */

export function formatUsd(value: string | null, approximate = false): string {
  if (value === null) return '—'
  const amount = Number(value)
  if (!Number.isFinite(amount)) return '—'
  const magnitude = Math.abs(amount)
  const digits = magnitude === 0 ? 2 : magnitude < 0.01 ? 4 : magnitude < 1 ? 3 : 2
  return `${approximate ? '≈ ' : ''}$${amount.toFixed(digits)}`
}

export function formatTokens(count: number | null): string {
  return count === null ? '—' : count.toLocaleString('en-US')
}

export function formatLatency(ms: number | null): string {
  if (ms === null) return '—'
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`
}

export function formatPercent(fraction: number): string {
  return `${Math.round(fraction * 100)}%`
}

/** A change against the previous window, or null when there is nothing to compare with. */
export function formatDelta(current: number, previous: number | null): { readonly text: string; readonly direction: 'up' | 'down' | 'flat' } | null {
  if (previous === null) return null
  if (previous === 0) return current === 0 ? { text: 'no change', direction: 'flat' } : { text: 'new', direction: 'up' }
  const change = (current - previous) / previous
  if (Math.abs(change) < 0.005) return { text: 'no change', direction: 'flat' }
  return { text: `${change > 0 ? '+' : '−'}${Math.round(Math.abs(change) * 100)}%`, direction: change > 0 ? 'up' : 'down' }
}

/** "gemini-2.5-flash" from "google/gemini-2.5-flash": the vendor prefix is noise on a footer. */
export function shortModel(model: string): string {
  const slash = model.lastIndexOf('/')
  return slash >= 0 ? model.slice(slash + 1) : model
}

export function formatWhen(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}
