import { useMemo, useState } from 'react'
import type { AiUsageDailyPoint } from '@venue/shared'
import { formatTokens, formatUsd } from '../../utils/aiUsageFormat'

const WIDTH = 720
const HEIGHT = 220
const PAD = { top: 12, right: 44, bottom: 26, left: 48 }
/** One colour per group, in the order groups first appear; the palette is the app's ambers and slates plus two accents. */
const COLOURS = ['#e0b64a', '#5eead4', '#c084fc', '#fb7185', '#60a5fa', '#a3e635'] as const

interface Day {
  readonly day: string
  readonly cost: number
  readonly requests: number
  readonly failed: number
  readonly tokens: number
  readonly segments: readonly { readonly group: string; readonly cost: number }[]
}

/**
 * Cost per day, stacked by feature, with the number of requests as a line.
 *
 * Drawn as SVG by hand rather than with a chart library: it is one chart, its
 * needs are fixed, and a library would be the largest dependency on the page
 * for two axes and some rectangles. Hover shows the day's figures.
 */
export function UsageChart({ points }: { readonly points: readonly AiUsageDailyPoint[] }): React.JSX.Element {
  const [hovered, setHovered] = useState<number | null>(null)

  const { days, groups } = useMemo(() => {
    const byDay = new Map<string, { cost: number; requests: number; failed: number; tokens: number; segments: { group: string; cost: number }[] }>()
    const seen: string[] = []
    for (const point of points) {
      if (!seen.includes(point.group)) seen.push(point.group)
      const entry = byDay.get(point.day) ?? { cost: 0, requests: 0, failed: 0, tokens: 0, segments: [] }
      const cost = Number(point.costUsd) || 0
      entry.cost += cost
      entry.requests += point.requests
      entry.failed += point.failed
      entry.tokens += point.totalTokens
      entry.segments.push({ group: point.group, cost })
      byDay.set(point.day, entry)
    }
    const list: Day[] = [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, entry]) => ({ day, ...entry }))
    return { days: list, groups: seen }
  }, [points])

  if (days.length === 0) {
    return <p className="py-10 text-center text-[12.5px] text-slate-500">No AI calls in this range.</p>
  }

  const plotWidth = WIDTH - PAD.left - PAD.right
  const plotHeight = HEIGHT - PAD.top - PAD.bottom
  const maxCost = Math.max(...days.map((day) => day.cost), 0.0001)
  const maxRequests = Math.max(...days.map((day) => day.requests), 1)
  const slot = plotWidth / days.length
  const bar = Math.max(2, Math.min(28, slot * 0.6))
  const x = (index: number): number => PAD.left + index * slot + slot / 2
  const yCost = (cost: number): number => PAD.top + plotHeight - (cost / maxCost) * plotHeight
  const yRequests = (count: number): number => PAD.top + plotHeight - (count / maxRequests) * plotHeight
  const colour = (group: string): string => COLOURS[Math.max(0, groups.indexOf(group)) % COLOURS.length] as string
  const line = days.map((day, index) => `${index === 0 ? 'M' : 'L'}${x(index).toFixed(1)},${yRequests(day.requests).toFixed(1)}`).join(' ')
  const ticks = [0, 0.5, 1]
  const labelEvery = Math.max(1, Math.ceil(days.length / 8))
  const active = hovered === null ? null : days[hovered]

  return (
    <div className="flex flex-col gap-2">
      <div className="relative">
        <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label="Daily AI cost by feature, with requests" className="w-full">
          {ticks.map((tick) => (
            <g key={tick}>
              <line x1={PAD.left} x2={WIDTH - PAD.right} y1={yCost(maxCost * tick)} y2={yCost(maxCost * tick)} stroke="#2a323e" strokeDasharray={tick === 0 ? undefined : '3 4'} />
              <text x={PAD.left - 6} y={yCost(maxCost * tick) + 3.5} textAnchor="end" fontSize="9" fill="#64748b">
                {formatUsd(String(maxCost * tick))}
              </text>
              <text x={WIDTH - PAD.right + 6} y={yRequests(maxRequests * tick) + 3.5} fontSize="9" fill="#64748b">
                {Math.round(maxRequests * tick)}
              </text>
            </g>
          ))}
          {days.map((day, index) => {
            let top = yCost(0)
            return (
              <g key={day.day} onMouseEnter={() => setHovered(index)} onMouseLeave={() => setHovered(null)}>
                <rect x={PAD.left + index * slot} y={PAD.top} width={slot} height={plotHeight} fill={hovered === index ? '#1d232c' : 'transparent'} />
                {day.segments.map((segment) => {
                  const height = (segment.cost / maxCost) * plotHeight
                  top -= height
                  return <rect key={segment.group} x={x(index) - bar / 2} y={top} width={bar} height={height} fill={colour(segment.group)} opacity={hovered === null || hovered === index ? 1 : 0.55} rx={1.5} />
                })}
                {index % labelEvery === 0 ? (
                  <text x={x(index)} y={HEIGHT - 8} textAnchor="middle" fontSize="9" fill="#64748b">
                    {day.day.slice(5)}
                  </text>
                ) : null}
              </g>
            )
          })}
          <path d={line} fill="none" stroke="#e2e8f0" strokeWidth="1.5" strokeLinejoin="round" pointerEvents="none" />
          {days.map((day, index) => (
            <circle key={day.day} cx={x(index)} cy={yRequests(day.requests)} r={hovered === index ? 3.5 : 2} fill="#e2e8f0" pointerEvents="none" />
          ))}
        </svg>
        {active ? (
          <div
            role="tooltip"
            className="pointer-events-none absolute top-2 rounded-lg border border-ink-700 bg-ink-950/95 px-2.5 py-2 text-[11px] text-slate-300 shadow-xl backdrop-blur"
            style={{ left: `${Math.min(84, Math.max(2, ((hovered ?? 0) / days.length) * 100 + 2))}%` }}
          >
            <p className="font-medium text-slate-100">{active.day}</p>
            <p className="font-mono">
              {formatUsd(String(active.cost))} · {active.requests} request{active.requests === 1 ? '' : 's'}
              {active.failed > 0 ? <span className="text-red-300"> · {active.failed} failed</span> : null} · {formatTokens(active.tokens)} tokens
            </p>
            {active.segments
              .filter((segment) => segment.cost > 0)
              .map((segment) => (
                <p key={segment.group} className="flex items-center gap-1.5 font-mono text-slate-400">
                  <span aria-hidden="true" className="h-1.5 w-3 rounded-full" style={{ background: colour(segment.group) }} />
                  {segment.group} {formatUsd(String(segment.cost))}
                </p>
              ))}
          </div>
        ) : null}
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[10.5px] text-slate-500" aria-label="Legend">
        {groups.map((group) => (
          <li key={group} className="flex items-center gap-1.5">
            <span aria-hidden="true" className="h-1.5 w-3 rounded-full" style={{ background: colour(group) }} /> {group} cost
          </li>
        ))}
        <li className="flex items-center gap-1.5">
          <span aria-hidden="true" className="h-px w-3 bg-slate-200" /> requests
        </li>
      </ul>
    </div>
  )
}
