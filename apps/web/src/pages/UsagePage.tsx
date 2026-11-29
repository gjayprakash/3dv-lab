import { useCallback, useEffect, useMemo, useState } from 'react'
import type { CSSProperties } from 'react'
import { ChevronDown, ChevronRight, Download, LoaderCircle, Receipt, TriangleAlert } from 'lucide-react'
import type {
  AiFeature,
  AiUsageBreakdownRow,
  AiUsageDailyPoint,
  AiUsageEventSummary,
  AiUsageGroupBy,
  AiUsageProjectRow,
  AiUsageStatus,
  AiUsageSummary,
} from '@venue/shared'
import { AI_FEATURES, AI_USAGE_STATUSES } from '@venue/shared'
import { api, apiErrorMessage } from '../api/client'
import { PageHeader } from '../components/ui/PageHeader'
import { UsageChart } from '../components/ui/UsageChart'
import { formatDelta, formatLatency, formatPercent, formatTokens, formatUsd, formatWhen, shortModel } from '../utils/aiUsageFormat'

type Preset = 'today' | '7d' | '30d' | 'custom'

interface Window {
  readonly from: string
  readonly to: string
}

const DAY_MS = 24 * 60 * 60 * 1000
const PRESETS: readonly { readonly id: Preset; readonly label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: '7d', label: '7 days' },
  { id: '30d', label: '30 days' },
  { id: 'custom', label: 'Custom' },
]
const EVENTS_PAGE = 50

/** `YYYY-MM-DD` of a moment in the browser's zone, for the date inputs. */
function dateInput(date: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** The window a preset means, ending now; a custom range covers whole local days. */
function windowFor(preset: Preset, customFrom: string, customTo: string): Window | null {
  const now = new Date()
  if (preset === 'today') {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    return { from: start.toISOString(), to: now.toISOString() }
  }
  if (preset === '7d') return { from: new Date(now.getTime() - 7 * DAY_MS).toISOString(), to: now.toISOString() }
  if (preset === '30d') return { from: new Date(now.getTime() - 30 * DAY_MS).toISOString(), to: now.toISOString() }
  const from = new Date(`${customFrom}T00:00:00`)
  const to = new Date(`${customTo}T00:00:00`)
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) return null
  return { from: from.toISOString(), to: new Date(to.getTime() + DAY_MS).toISOString() }
}

/**
 * What the models have cost this account, by day, feature, model and project.
 *
 * Everything on the page is the signed-in user's own usage, read from the
 * daily rollups (tiles, chart, breakdown) and the event rows (projects, the
 * list). A figure marked "≈" is an estimate from the price list that Mesh
 * has not yet confirmed; the nightly reconciliation settles the rest.
 */
export function UsagePage(): React.JSX.Element {
  const [preset, setPreset] = useState<Preset>('30d')
  const [customFrom, setCustomFrom] = useState(() => dateInput(new Date(Date.now() - 7 * DAY_MS)))
  const [customTo, setCustomTo] = useState(() => dateInput(new Date()))
  const window = useMemo(() => windowFor(preset, customFrom, customTo), [preset, customFrom, customTo])

  const [summary, setSummary] = useState<AiUsageSummary | null>(null)
  const [daily, setDaily] = useState<AiUsageDailyPoint[]>([])
  const [projects, setProjects] = useState<AiUsageProjectRow[]>([])
  const [breakdownBy, setBreakdownBy] = useState<AiUsageGroupBy>('feature')
  const [breakdown, setBreakdown] = useState<AiUsageBreakdownRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!window) return
    let cancelled = false
    setLoading(true)
    setError(null)
    Promise.all([api.aiUsageSummary(window.from, window.to), api.aiUsageDaily(window.from, window.to, 'feature'), api.aiUsageProjects(window.from, window.to)])
      .then(([nextSummary, nextDaily, nextProjects]) => {
        if (cancelled) return
        setSummary(nextSummary)
        setDaily(nextDaily)
        setProjects(nextProjects)
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(apiErrorMessage(cause))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [window])

  useEffect(() => {
    if (!window) return
    let cancelled = false
    api
      .aiUsageBreakdown(window.from, window.to, breakdownBy)
      .then((rows) => {
        if (!cancelled) setBreakdown(rows)
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(apiErrorMessage(cause))
      })
    return () => {
      cancelled = true
    }
  }, [window, breakdownBy])

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-5xl px-8 py-10">
        <PageHeader
          icon={Receipt}
          title="AI Usage"
          subtitle="Every call to the stylist and the drafter, with its tokens, cost and outcome. Figures marked ≈ are estimated from the price list until Mesh confirms the charge."
        >
          {window ? (
            <a
              href={api.aiUsageExportUrl(window.from, window.to)}
              download
              className="flex items-center gap-2 rounded-lg border border-ink-700 px-3.5 py-2 text-[13px] text-slate-300 transition-colors hover:border-amber-400/50 hover:text-slate-100"
            >
              <Download size={14} /> Export CSV
            </a>
          ) : null}
        </PageHeader>

        <div className="anim-rise anim-stagger mt-6 flex flex-wrap items-center gap-2" style={{ '--i': 1 } as CSSProperties}>
          <div className="flex gap-1 rounded-lg bg-ink-900 p-1" role="group" aria-label="Range">
            {PRESETS.map((option) => (
              <button
                key={option.id}
                type="button"
                onClick={() => setPreset(option.id)}
                aria-pressed={preset === option.id}
                className={`rounded-md px-3 py-1.5 text-[12px] font-medium transition ${
                  preset === option.id ? 'bg-amber-400 text-ink-950' : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
          {preset === 'custom' ? (
            <div className="flex items-center gap-2 text-[12px] text-slate-400">
              <input type="date" value={customFrom} max={customTo} onChange={(event) => setCustomFrom(event.target.value)} className={DATE_INPUT} aria-label="From" />
              <span>to</span>
              <input type="date" value={customTo} min={customFrom} onChange={(event) => setCustomTo(event.target.value)} className={DATE_INPUT} aria-label="To" />
              {!window ? <span className="text-red-300">Pick a start on or before the end.</span> : null}
            </div>
          ) : null}
          {loading ? <LoaderCircle size={14} className="ml-1 animate-spin text-amber-400" /> : null}
        </div>

        {error ? (
          <p className="anim-rise mt-5 flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2.5 text-[12.5px] text-red-200">
            <TriangleAlert size={15} className="mt-px shrink-0" /> {error}
          </p>
        ) : null}

        {summary ? <Tiles summary={summary} /> : null}

        <Section title="Cost by day" index={3} note="Bars are cost by feature; the line is requests.">
          <UsageChart points={daily} />
        </Section>

        <Section
          title="Breakdown"
          index={4}
          actions={
            <div className="flex gap-1 rounded-lg bg-ink-950 p-1" role="group" aria-label="Break down by">
              {(['feature', 'model'] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => setBreakdownBy(option)}
                  aria-pressed={breakdownBy === option}
                  className={`rounded-md px-2.5 py-1 text-[11.5px] font-medium transition ${
                    breakdownBy === option ? 'bg-amber-400 text-ink-950' : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {option === 'feature' ? 'Feature' : 'Model'}
                </button>
              ))}
            </div>
          }
        >
          <Table
            empty="Nothing in this range."
            head={[breakdownBy === 'feature' ? 'Feature' : 'Model', 'Requests', 'Failed', 'Prompt', 'Completion', 'Cost', 'Avg latency', 'Max latency']}
            numeric={[false, true, true, true, true, true, true, true]}
            rows={breakdown.map((row) => [
              breakdownBy === 'model' ? shortModel(row.key) : row.key,
              String(row.requests),
              row.failed > 0 ? `${row.failed}` : '—',
              formatTokens(row.promptTokens),
              formatTokens(row.completionTokens),
              formatUsd(row.costUsd),
              formatLatency(row.avgLatencyMs),
              formatLatency(row.maxLatencyMs),
            ])}
          />
        </Section>

        <Section title="By project" index={5} note="Calls made from inside a project. Each counts at its best known figure.">
          <Table
            empty="No calls were made from inside a project in this range."
            head={['Project', 'Requests', 'Cost']}
            numeric={[false, true, true]}
            rows={projects.map((row) => [row.projectName ?? 'Deleted project', String(row.requests), formatUsd(row.costUsd)])}
          />
        </Section>

        {window ? <Events window={window} /> : null}
      </div>
    </div>
  )
}

const DATE_INPUT =
  'rounded-md border border-ink-600 bg-ink-950 px-2 py-1.5 text-[12px] text-slate-100 outline-none focus:border-amber-400 [color-scheme:dark]'

function Tiles({ summary }: { readonly summary: AiUsageSummary }): React.JSX.Element {
  const previous = summary.previous
  const rate = summary.requests > 0 ? summary.succeeded / summary.requests : 0
  const previousRate = previous && previous.requests > 0 ? previous.succeeded / previous.requests : null
  const tiles: readonly { readonly label: string; readonly value: string; readonly delta: ReturnType<typeof formatDelta>; readonly lowerIsBetter?: boolean }[] = [
    { label: 'Cost', value: formatUsd(summary.costUsd), delta: formatDelta(Number(summary.costUsd), previous ? Number(previous.costUsd) : null), lowerIsBetter: true },
    { label: 'Requests', value: String(summary.requests), delta: formatDelta(summary.requests, previous?.requests ?? null) },
    { label: 'Success rate', value: summary.requests > 0 ? formatPercent(rate) : '—', delta: formatDelta(rate, previousRate) },
    { label: 'Tokens', value: formatTokens(summary.totalTokens), delta: formatDelta(summary.totalTokens, previous?.totalTokens ?? null), lowerIsBetter: true },
    { label: 'Avg latency', value: formatLatency(summary.avgLatencyMs), delta: formatDelta(summary.avgLatencyMs, previous?.avgLatencyMs ?? null), lowerIsBetter: true },
  ]
  return (
    <div className="anim-rise anim-stagger mt-6 grid gap-3 sm:grid-cols-3 lg:grid-cols-5" style={{ '--i': 2 } as CSSProperties}>
      {tiles.map((tile) => {
        const good = tile.delta && tile.delta.direction !== 'flat' ? (tile.delta.direction === 'down') === (tile.lowerIsBetter ?? false) : null
        return (
          <div key={tile.label} className="rounded-xl border border-ink-700 bg-ink-900 p-3.5">
            <p className="text-[10.5px] tracking-wide text-slate-500 uppercase">{tile.label}</p>
            <p className="mt-1 font-mono text-[20px] text-slate-50">{tile.value}</p>
            <p className={`mt-0.5 text-[11px] ${good === null ? 'text-slate-600' : good ? 'text-emerald-300' : 'text-amber-300'}`}>
              {tile.delta ? `${tile.delta.text} vs previous period` : 'no previous period'}
            </p>
          </div>
        )
      })}
    </div>
  )
}

function Section({
  title,
  index,
  note,
  actions,
  children,
}: {
  readonly title: string
  readonly index: number
  readonly note?: string
  readonly actions?: React.ReactNode
  readonly children: React.ReactNode
}): React.JSX.Element {
  return (
    <section className="anim-rise anim-stagger mt-6 rounded-xl border border-ink-700 bg-ink-900 p-4" style={{ '--i': index } as CSSProperties}>
      <header className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-[13px] font-semibold text-slate-100">{title}</h2>
          {note ? <p className="text-[11px] text-slate-500">{note}</p> : null}
        </div>
        {actions}
      </header>
      {children}
    </section>
  )
}

function Table({
  head,
  rows,
  numeric,
  empty,
}: {
  readonly head: readonly string[]
  readonly rows: readonly (readonly string[])[]
  readonly numeric: readonly boolean[]
  readonly empty: string
}): React.JSX.Element {
  if (rows.length === 0) return <p className="py-4 text-[12px] text-slate-500">{empty}</p>
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-[12px]">
        <thead className="text-[10px] tracking-wide text-slate-500 uppercase">
          <tr>
            {head.map((label, index) => (
              <th key={label} className={`px-2 py-1.5 font-medium ${numeric[index] ? 'text-right' : ''}`}>
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, rowIndex) => (
            <tr key={rowIndex} className="border-t border-ink-800 text-slate-300">
              {row.map((cell, index) => (
                <td key={index} className={`px-2 py-1.5 ${numeric[index] ? 'text-right font-mono' : ''}`}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** The event list: filters, a page at a time, each row opening to its details. */
function Events({ window }: { readonly window: Window }): React.JSX.Element {
  const [feature, setFeature] = useState<AiFeature | ''>('')
  const [status, setStatus] = useState<AiUsageStatus | ''>('')
  const [model, setModel] = useState('')
  const [items, setItems] = useState<AiUsageEventSummary[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<string | null>(null)

  const load = useCallback(
    async (after: string | null): Promise<void> => {
      setLoading(true)
      setError(null)
      try {
        const page = await api.aiUsageEvents({ from: window.from, to: window.to, cursor: after, limit: EVENTS_PAGE, feature, status, model: model.trim() })
        setItems((current) => (after ? [...current, ...page.items] : [...page.items]))
        setCursor(page.nextCursor)
      } catch (cause) {
        setError(apiErrorMessage(cause))
      } finally {
        setLoading(false)
      }
    },
    [window, feature, status, model],
  )

  useEffect(() => {
    // Typing a model name refetches once the typing pauses, not per keystroke.
    const timer = setTimeout(() => void load(null), 250)
    return () => clearTimeout(timer)
  }, [load])

  return (
    <Section
      title="Recent calls"
      index={6}
      actions={
        <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
          <select value={feature} onChange={(event) => setFeature(event.target.value as AiFeature | '')} className={SELECT} aria-label="Feature">
            <option value="">All features</option>
            {AI_FEATURES.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
          <select value={status} onChange={(event) => setStatus(event.target.value as AiUsageStatus | '')} className={SELECT} aria-label="Status">
            <option value="">All statuses</option>
            {AI_USAGE_STATUSES.map((option) => (
              <option key={option} value={option}>
                {option.replace('_', ' ')}
              </option>
            ))}
          </select>
          <input value={model} onChange={(event) => setModel(event.target.value)} placeholder="Model" aria-label="Model" className={`${SELECT} w-40`} />
        </div>
      }
    >
      {error ? <p className="mb-2 text-[12px] text-red-300">{error}</p> : null}
      {items.length === 0 && !loading ? <p className="py-4 text-[12px] text-slate-500">No calls match.</p> : null}
      {items.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[12px]">
            <thead className="text-[10px] tracking-wide text-slate-500 uppercase">
              <tr>
                <th className="w-6 px-1 py-1.5" />
                <th className="px-2 py-1.5 font-medium">Time</th>
                <th className="px-2 py-1.5 font-medium">Feature</th>
                <th className="px-2 py-1.5 font-medium">Model</th>
                <th className="px-2 py-1.5 text-right font-medium">Tokens</th>
                <th className="px-2 py-1.5 text-right font-medium">Cost</th>
                <th className="px-2 py-1.5 font-medium">Status</th>
                <th className="px-2 py-1.5 text-right font-medium">Latency</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => {
                const failed = item.status !== 'success' && item.status !== 'pending'
                const open = expanded === item.id
                return (
                  <EventRow key={item.id} item={item} failed={failed} open={open} onToggle={() => setExpanded(open ? null : item.id)} />
                )
              })}
            </tbody>
          </table>
        </div>
      ) : null}
      <div className="mt-3 flex items-center gap-3">
        {cursor ? (
          <button
            type="button"
            onClick={() => void load(cursor)}
            disabled={loading}
            className="rounded-lg border border-ink-700 px-3 py-1.5 text-[12px] text-slate-300 transition hover:border-amber-400/50 disabled:opacity-50"
          >
            Load more
          </button>
        ) : null}
        {loading ? <LoaderCircle size={14} className="animate-spin text-amber-400" /> : null}
      </div>
    </Section>
  )
}

const SELECT = 'rounded-md border border-ink-600 bg-ink-950 px-2 py-1.5 text-[11.5px] text-slate-200 outline-none focus:border-amber-400'

function EventRow({
  item,
  failed,
  open,
  onToggle,
}: {
  readonly item: AiUsageEventSummary
  readonly failed: boolean
  readonly open: boolean
  readonly onToggle: () => void
}): React.JSX.Element {
  const tone = failed ? 'text-red-300' : 'text-slate-300'
  return (
    <>
      <tr className={`cursor-pointer border-t border-ink-800 ${tone} hover:bg-ink-850`} onClick={onToggle}>
        <td className="px-1 py-1.5 text-slate-500">{open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}</td>
        <td className="px-2 py-1.5 whitespace-nowrap text-slate-500">{formatWhen(item.createdAt)}</td>
        <td className="px-2 py-1.5">
          {item.feature}
          {item.isRetry ? <span className="ml-1 text-[10px] text-amber-300/80">retry</span> : null}
        </td>
        <td className="px-2 py-1.5 font-mono">{shortModel(item.model ?? item.modelRequested)}</td>
        <td className="px-2 py-1.5 text-right font-mono">{formatTokens(item.totalTokens)}</td>
        <td className="px-2 py-1.5 text-right font-mono">{formatUsd(item.costUsd ?? item.estimatedCostUsd, item.costUsd === null)}</td>
        <td className="px-2 py-1.5">{item.status.replace('_', ' ')}</td>
        <td className="px-2 py-1.5 text-right font-mono">{formatLatency(item.latencyMs)}</td>
      </tr>
      {open ? (
        <tr className="border-t border-ink-800 bg-ink-950/60">
          <td />
          <td colSpan={7} className="px-2 py-2.5">
            <dl className="grid gap-x-6 gap-y-1.5 text-[11.5px] sm:grid-cols-2 lg:grid-cols-3">
              <Detail label="Purpose" value={`${item.purpose} · attempt ${item.attemptNo}${item.fallbackTriggered ? ' · gateway fallback' : ''}`} />
              <Detail label="Model requested" value={item.modelRequested} mono />
              <Detail label="Provider" value={item.provider ?? '—'} />
              <Detail
                label="Tokens"
                value={`${formatTokens(item.promptTokens)} prompt · ${formatTokens(item.completionTokens)} completion${item.cachedTokens ? ` · ${formatTokens(item.cachedTokens)} cached` : ''}${item.imageTokens ? ` · ${formatTokens(item.imageTokens)} image` : ''}${item.reasoningTokens ? ` · ${formatTokens(item.reasoningTokens)} reasoning` : ''}`}
                mono
              />
              <Detail label="Cost" value={`${formatUsd(item.costUsd)} confirmed · ${formatUsd(item.estimatedCostUsd, true)} estimated · ${item.costSource.replace('_', ' ')}`} mono />
              <Detail label="Latency" value={`${formatLatency(item.latencyMs)} ours${item.providerLatencyMs !== null ? ` · ${formatLatency(item.providerLatencyMs)} provider` : ''}${item.ttftMs !== null ? ` · ${formatLatency(item.ttftMs)} to first token` : ''}`} mono />
              {item.errorCode || item.errorMessage || item.httpStatus ? (
                <Detail
                  label="Error"
                  value={[item.httpStatus ? `HTTP ${item.httpStatus}` : null, item.errorCode, item.errorCategory, item.failureStage, item.errorMessage].filter(Boolean).join(' · ')}
                  tone="text-red-300"
                />
              ) : null}
              <Detail label="Mesh request id" value={item.requestId ?? '—'} mono />
              <Detail label="Session" value={item.sessionId ?? '—'} mono />
              <Detail label="Completed" value={item.completedAt ? formatWhen(item.completedAt) : '—'} />
            </dl>
          </td>
        </tr>
      ) : null}
    </>
  )
}

function Detail({ label, value, mono = false, tone = 'text-slate-300' }: { readonly label: string; readonly value: string; readonly mono?: boolean; readonly tone?: string }): React.JSX.Element {
  return (
    <div className="min-w-0">
      <dt className="text-[10px] tracking-wide text-slate-500 uppercase">{label}</dt>
      <dd className={`break-words ${tone} ${mono ? 'font-mono' : ''}`}>{value}</dd>
    </div>
  )
}
