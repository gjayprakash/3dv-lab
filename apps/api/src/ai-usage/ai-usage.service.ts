import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import { Prisma, type AiUsageEvent } from '@prisma/client'
import type {
  AiUsageBreakdownRow,
  AiUsageDailyPoint,
  AiUsageEventPage,
  AiUsageEventSummary,
  AiUsageGroupBy,
  AiUsageProjectRow,
  AiUsageSessionSummary,
  AiUsageSummary,
} from '@venue/shared'
import type { Response } from 'express'
import { PrismaService } from '../prisma/prisma.service'
import type { EventsQueryDto } from './ai-usage.dto'

const DAY_MS = 24 * 60 * 60 * 1000
const DEFAULT_RANGE_DAYS = 30
const MAX_RANGE_DAYS = 366
/** A bar per day is readable to about a quarter; past that the chart is a smear. */
const MAX_CHART_DAYS = 92
const DEFAULT_PAGE = 50
const SESSION_TAKE = 200
const EXPORT_CAP = 10_000
const EXPORT_PAGE = 1_000
const ZERO = new Prisma.Decimal(0)

/** A resolved window: `[from, to)` on events, `[fromDay, toDay)` on the daily table. */
export interface Range {
  readonly from: Date
  readonly to: Date
  readonly fromDay: Date
  /** Exclusive: the first day *after* the window. */
  readonly toDay: Date
}

/** The sums the summary and the breakdown both read off the daily table. */
interface DailySums {
  readonly requests: number
  readonly succeeded: number
  readonly failed: number
  readonly promptTokens: number
  readonly completionTokens: number
  readonly totalTokens: number
  readonly costUsd: Prisma.Decimal
  readonly estimatedCostUsd: Prisma.Decimal
  readonly latencySumMs: number
  readonly latencyMaxMs: number
}

interface ProjectRowRaw {
  readonly projectId: string
  readonly projectName: string | null
  readonly requests: number
  readonly costUsd: string
}

/**
 * Reads for the dashboard, the receipts and the session pill.
 *
 * Everything scoped to one user: the daily table serves the totals, the
 * chart and the breakdown, so those cost a few hundred rows however long
 * the account has been in use; the events table serves the lists, paged by
 * keyset so page fifty is as cheap as page one. Money leaves as strings.
 */
@Injectable()
export class AiUsageService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * The window a request asked for, or the last thirty days. Bounded to a
   * year: the daily table makes long windows cheap, but a chart of one is not
   * something anyone reads.
   */
  static range(from?: string, to?: string): Range {
    const end = to ? new Date(to) : new Date()
    const start = from ? new Date(from) : new Date(end.getTime() - DEFAULT_RANGE_DAYS * DAY_MS)
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) throw new BadRequestException('from and to must be ISO dates.')
    if (start >= end) throw new BadRequestException('from must be before to.')
    if (end.getTime() - start.getTime() > MAX_RANGE_DAYS * DAY_MS) throw new BadRequestException(`The range may span at most ${MAX_RANGE_DAYS} days.`)
    const fromDay = startOfUtcDay(start)
    const endDay = startOfUtcDay(end)
    return { from: start, to: end, fromDay, toDay: end.getTime() > endDay.getTime() ? new Date(endDay.getTime() + DAY_MS) : endDay }
  }

  async summary(userId: string, range: Range): Promise<AiUsageSummary> {
    const current = await this.sums(userId, range.fromDay, range.toDay)
    // The equal window before this one, for the deltas on the tiles.
    const span = range.toDay.getTime() - range.fromDay.getTime()
    const previous = await this.sums(userId, new Date(range.fromDay.getTime() - span), range.fromDay)
    const shape = (sums: DailySums, from: Date, to: Date): Omit<AiUsageSummary, 'previous'> => ({
      from: from.toISOString(),
      to: to.toISOString(),
      requests: sums.requests,
      succeeded: sums.succeeded,
      failed: sums.failed,
      promptTokens: sums.promptTokens,
      completionTokens: sums.completionTokens,
      totalTokens: sums.totalTokens,
      costUsd: sums.costUsd.toString(),
      estimatedCostUsd: sums.estimatedCostUsd.toString(),
      avgLatencyMs: sums.requests > 0 ? Math.round(sums.latencySumMs / sums.requests) : 0,
    })
    return {
      ...shape(current, range.from, range.to),
      previous: previous.requests > 0 ? shape(previous, new Date(range.fromDay.getTime() - span), range.fromDay) : null,
    }
  }

  /** One point per day per group, days with nothing filled in as zeros so bars line up. */
  async daily(userId: string, range: Range, groupBy: AiUsageGroupBy): Promise<AiUsageDailyPoint[]> {
    const days = Math.round((range.toDay.getTime() - range.fromDay.getTime()) / DAY_MS)
    if (days > MAX_CHART_DAYS) throw new BadRequestException(`The daily series may span at most ${MAX_CHART_DAYS} days.`)
    const rows = await this.prisma.aiUsageDaily.groupBy({
      by: ['day', groupBy],
      where: { userId, day: { gte: range.fromDay, lt: range.toDay } },
      _sum: { requests: true, failed: true, totalTokens: true, costUsd: true },
    })
    const byKey = new Map<string, AiUsageDailyPoint>()
    const groups = new Set<string>()
    for (const row of rows) {
      const group = groupBy === 'feature' ? row.feature : row.model
      groups.add(group)
      const day = dayKey(row.day)
      byKey.set(`${day}|${group}`, {
        day,
        group,
        requests: row._sum.requests ?? 0,
        failed: row._sum.failed ?? 0,
        totalTokens: row._sum.totalTokens ?? 0,
        costUsd: (row._sum.costUsd ?? ZERO).toString(),
      })
    }
    const points: AiUsageDailyPoint[] = []
    const sortedGroups = [...groups].sort()
    for (let i = 0; i < days; i += 1) {
      const day = dayKey(new Date(range.fromDay.getTime() + i * DAY_MS))
      for (const group of sortedGroups) {
        points.push(byKey.get(`${day}|${group}`) ?? { day, group, requests: 0, failed: 0, totalTokens: 0, costUsd: '0' })
      }
    }
    return points
  }

  async breakdown(userId: string, range: Range, by: AiUsageGroupBy): Promise<AiUsageBreakdownRow[]> {
    const rows = await this.prisma.aiUsageDaily.groupBy({
      by: [by],
      where: { userId, day: { gte: range.fromDay, lt: range.toDay } },
      _sum: { requests: true, failed: true, promptTokens: true, completionTokens: true, costUsd: true, latencySumMs: true },
      _max: { latencyMaxMs: true },
    })
    return rows
      .map((row) => {
        const requests = row._sum.requests ?? 0
        return {
          key: by === 'feature' ? row.feature : row.model,
          requests,
          failed: row._sum.failed ?? 0,
          promptTokens: row._sum.promptTokens ?? 0,
          completionTokens: row._sum.completionTokens ?? 0,
          costUsd: (row._sum.costUsd ?? ZERO).toString(),
          avgLatencyMs: requests > 0 ? Math.round(Number(row._sum.latencySumMs ?? 0) / requests) : 0,
          maxLatencyMs: row._max.latencyMaxMs ?? 0,
        }
      })
      .sort((a, b) => Number(b.costUsd) - Number(a.costUsd) || b.requests - a.requests)
  }

  /**
   * Spend by project, from the events: the daily table has no project in its
   * key, and a project's spend is asked for far less often than a day's. Each
   * event counts at its best known figure — Mesh's where settled, ours until.
   */
  async projects(userId: string, range: Range): Promise<AiUsageProjectRow[]> {
    const rows = await this.prisma.$queryRaw<ProjectRowRaw[]>`
      SELECT e."projectId" AS "projectId",
             p."name" AS "projectName",
             COUNT(*)::int AS "requests",
             COALESCE(SUM(COALESCE(e."costUsd", e."estimatedCostUsd", 0)), 0)::text AS "costUsd"
      FROM "ai_usage_events" e
      LEFT JOIN "projects" p ON p."id" = e."projectId"
      WHERE e."userId" = ${userId}::uuid
        AND e."projectId" IS NOT NULL
        AND e."createdAt" >= ${range.from}
        AND e."createdAt" < ${range.to}
      GROUP BY e."projectId", p."name"
      ORDER BY SUM(COALESCE(e."costUsd", e."estimatedCostUsd", 0)) DESC, COUNT(*) DESC
      LIMIT 100`
    return rows.map((row) => ({ projectId: row.projectId, projectName: row.projectName, requests: row.requests, costUsd: row.costUsd }))
  }

  /**
   * Newest first, a page at a time. The cursor is the last row's
   * `(createdAt, id)`: rows before that pair are the next page, whatever was
   * inserted meanwhile, which an offset could not promise.
   */
  async events(userId: string, query: EventsQueryDto): Promise<AiUsageEventPage> {
    const range = AiUsageService.range(query.from, query.to)
    const limit = query.limit ?? DEFAULT_PAGE
    const cursor = decodeCursor(query.cursor)
    const rows = await this.prisma.aiUsageEvent.findMany({
      where: {
        userId,
        createdAt: { gte: range.from, lt: range.to },
        ...(query.feature ? { feature: query.feature } : {}),
        ...(query.status ? { status: query.status } : {}),
        ...(query.model ? { OR: [{ model: query.model }, { modelRequested: query.model }] } : {}),
        ...(cursor
          ? { OR: [{ createdAt: { lt: cursor.createdAt } }, { createdAt: cursor.createdAt, id: { lt: cursor.id } }] }
          : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    })
    const page = rows.slice(0, limit)
    const last = page[page.length - 1]
    return {
      items: page.map(toSummary),
      nextCursor: rows.length > limit && last ? encodeCursor(last) : null,
    }
  }

  async event(userId: string, id: string): Promise<AiUsageEventSummary> {
    const row = await this.prisma.aiUsageEvent.findFirst({ where: { id, userId } })
    if (!row) throw new NotFoundException('Usage event not found.')
    return toSummary(row)
  }

  /** What one tab has spent: its rows, summed at their best known figure. */
  async session(userId: string, sessionId: string): Promise<AiUsageSessionSummary> {
    const rows = await this.prisma.aiUsageEvent.findMany({
      where: { userId, sessionId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: SESSION_TAKE,
    })
    let cost = ZERO
    let estimated = ZERO
    let tokens = 0
    let failed = 0
    for (const row of rows) {
      cost = cost.add(row.costUsd ?? row.estimatedCostUsd ?? ZERO)
      estimated = estimated.add(row.estimatedCostUsd ?? ZERO)
      tokens += row.totalTokens ?? 0
      if (row.status !== 'success' && row.status !== 'pending') failed += 1
    }
    return {
      sessionId,
      requests: rows.length,
      failed,
      totalTokens: tokens,
      costUsd: cost.toString(),
      estimatedCostUsd: estimated.toString(),
      items: rows.map(toSummary),
    }
  }

  /** The window's events as CSV, written as they are read, capped so one click cannot dump a year of rows. */
  async exportCsv(userId: string, range: Range, res: Response): Promise<void> {
    const name = `ai-usage-${dayKey(range.from)}-to-${dayKey(range.to)}.csv`
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`)
    res.write(`${CSV_COLUMNS.join(',')}\n`)
    let cursor: { createdAt: Date; id: string } | null = null
    let written = 0
    while (written < EXPORT_CAP) {
      const rows: AiUsageEvent[] = await this.prisma.aiUsageEvent.findMany({
        where: {
          userId,
          createdAt: { gte: range.from, lt: range.to },
          ...(cursor ? { OR: [{ createdAt: { lt: cursor.createdAt } }, { createdAt: cursor.createdAt, id: { lt: cursor.id } }] } : {}),
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: Math.min(EXPORT_PAGE, EXPORT_CAP - written),
      })
      for (const row of rows) res.write(`${csvLine(toSummary(row))}\n`)
      written += rows.length
      const last = rows[rows.length - 1]
      if (rows.length < EXPORT_PAGE || !last) break
      cursor = { createdAt: last.createdAt, id: last.id }
    }
    res.end()
  }

  private async sums(userId: string, fromDay: Date, toDay: Date): Promise<DailySums> {
    const result = await this.prisma.aiUsageDaily.aggregate({
      where: { userId, day: { gte: fromDay, lt: toDay } },
      _sum: {
        requests: true,
        succeeded: true,
        failed: true,
        promptTokens: true,
        completionTokens: true,
        totalTokens: true,
        costUsd: true,
        estimatedCostUsd: true,
        latencySumMs: true,
      },
      _max: { latencyMaxMs: true },
    })
    return {
      requests: result._sum.requests ?? 0,
      succeeded: result._sum.succeeded ?? 0,
      failed: result._sum.failed ?? 0,
      promptTokens: result._sum.promptTokens ?? 0,
      completionTokens: result._sum.completionTokens ?? 0,
      totalTokens: result._sum.totalTokens ?? 0,
      costUsd: result._sum.costUsd ?? ZERO,
      estimatedCostUsd: result._sum.estimatedCostUsd ?? ZERO,
      latencySumMs: Number(result._sum.latencySumMs ?? 0),
      latencyMaxMs: result._max.latencyMaxMs ?? 0,
    }
  }
}

const CSV_COLUMNS = [
  'id',
  'createdAt',
  'completedAt',
  'feature',
  'purpose',
  'status',
  'modelRequested',
  'model',
  'provider',
  'attemptNo',
  'promptTokens',
  'completionTokens',
  'totalTokens',
  'estimatedCostUsd',
  'costUsd',
  'costSource',
  'latencyMs',
  'httpStatus',
  'errorCode',
  'errorMessage',
  'projectId',
  'sessionId',
  'requestId',
] as const

function csvLine(row: AiUsageEventSummary): string {
  return CSV_COLUMNS.map((column) => csvCell(row[column])).join(',')
}

function csvCell(value: string | number | boolean | null): string {
  if (value === null) return ''
  const text = String(value)
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/** Everything but the tags and the pricing snapshot, money as strings, dates as ISO. */
export function toSummary(row: AiUsageEvent): AiUsageEventSummary {
  return {
    id: row.id,
    requestId: row.requestId,
    createdAt: row.createdAt.toISOString(),
    completedAt: row.completedAt?.toISOString() ?? null,
    projectId: row.projectId,
    sessionId: row.sessionId,
    feature: row.feature,
    purpose: row.purpose,
    modelRequested: row.modelRequested,
    model: row.model,
    provider: row.provider,
    attemptNo: row.attemptNo,
    isRetry: row.isRetry,
    fallbackTriggered: row.fallbackTriggered,
    promptTokens: row.promptTokens,
    completionTokens: row.completionTokens,
    totalTokens: row.totalTokens,
    cachedTokens: row.cachedTokens,
    imageTokens: row.imageTokens,
    reasoningTokens: row.reasoningTokens,
    costUsd: row.costUsd?.toString() ?? null,
    platformFeeUsd: row.platformFeeUsd?.toString() ?? null,
    estimatedCostUsd: row.estimatedCostUsd?.toString() ?? null,
    costSource: row.costSource,
    latencyMs: row.latencyMs,
    providerLatencyMs: row.providerLatencyMs,
    ttftMs: row.ttftMs,
    status: row.status,
    httpStatus: row.httpStatus,
    errorCode: row.errorCode,
    errorCategory: row.errorCategory,
    errorMessage: row.errorMessage,
    failureStage: row.failureStage,
    imageCount: row.imageCount,
  }
}

function startOfUtcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()))
}

function dayKey(date: Date): string {
  return date.toISOString().slice(0, 10)
}

function encodeCursor(row: { createdAt: Date; id: string }): string {
  return Buffer.from(JSON.stringify([row.createdAt.toISOString(), row.id]), 'utf8').toString('base64url')
}

/** A cursor that does not decode is the client's mistake, not a page. */
function decodeCursor(cursor: string | undefined): { createdAt: Date; id: string } | null {
  if (!cursor) return null
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    if (!Array.isArray(parsed) || parsed.length !== 2) throw new Error('shape')
    const [iso, id] = parsed as [unknown, unknown]
    if (typeof iso !== 'string' || typeof id !== 'string') throw new Error('shape')
    const createdAt = new Date(iso)
    if (Number.isNaN(createdAt.getTime())) throw new Error('date')
    return { createdAt, id }
  } catch {
    throw new BadRequestException('Invalid cursor.')
  }
}
