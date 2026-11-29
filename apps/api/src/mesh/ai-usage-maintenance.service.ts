import { Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Cron } from '@nestjs/schedule'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { AiUsageRecorder, keyOfRow } from './ai-usage-recorder.service'
import { MeshUsageClient, type MeshUsageEvent } from './mesh-usage.client'

/** A call the SDK gives 60 s; a row still pending after five minutes belongs to a process that died. */
const PENDING_MS = 5 * 60 * 1000
const SWEEP_BATCH = 500
const PAGE = 200
/** A day of Mesh rows at 200 a page; past this something is wrong and the job stops rather than spins. */
const MAX_PAGES = 200
const DEFAULT_RETENTION_DAYS = 180
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The two jobs that keep the ledger honest over time.
 *
 * Every five minutes, rows left `pending` — a call whose process died before
 * it could write the outcome — are closed as timeouts and counted, so a
 * crash never leaves a request off the bill. Nightly, yesterday's rows are
 * compared with Mesh's: a cost Mesh states differently is corrected, a
 * request Mesh has that we never wrote is added under the user its tags
 * name, and the day's total is checked against Mesh's own sum. Then events
 * older than the retention window go, once their day is safely in the daily
 * table, which is what the dashboard reads for anything that old.
 */
@Injectable()
export class AiUsageMaintenanceService {
  private readonly logger = new Logger(AiUsageMaintenanceService.name)
  private readonly retentionDays: number

  constructor(
    private readonly prisma: PrismaService,
    private readonly usage: MeshUsageClient,
    private readonly recorder: AiUsageRecorder,
    config: ConfigService,
  ) {
    const configured = Number(config.get<string>('AI_USAGE_RETENTION_DAYS'))
    this.retentionDays = Number.isInteger(configured) && configured > 0 ? configured : DEFAULT_RETENTION_DAYS
  }

  @Cron('*/5 * * * *')
  async sweepPending(now: Date = new Date()): Promise<number> {
    try {
      const rows = await this.prisma.aiUsageEvent.findMany({
        where: { status: 'pending', createdAt: { lt: new Date(now.getTime() - PENDING_MS) } },
        take: SWEEP_BATCH,
      })
      for (const row of rows) {
        await this.prisma.aiUsageEvent.update({
          where: { id: row.id },
          data: { status: 'timeout', errorCategory: 'connection', errorMessage: 'No outcome was recorded; the process ended mid-call.', completedAt: now },
        })
        // Never rolled up: the outcome write is what does that, and it never ran.
        await this.recorder.rollup(keyOfRow(row), { requests: 1, failed: 1 })
      }
      if (rows.length > 0) this.logger.warn(`closed ${rows.length} pending usage row(s) as timeouts`)
      return rows.length
    } catch (cause) {
      this.logger.warn(`sweep: ${cause instanceof Error ? cause.message : String(cause)}`)
      return 0
    }
  }

  @Cron('0 3 * * *')
  async nightly(): Promise<void> {
    const today = startOfUtcDay(new Date())
    const yesterday = new Date(today.getTime() - 24 * 60 * 60 * 1000)
    if (this.usage.configured) {
      try {
        await this.reconcile(yesterday, today)
      } catch (cause) {
        this.logger.warn(`reconcile: ${cause instanceof Error ? cause.message : String(cause)}`)
      }
    }
    try {
      const removed = await this.prune(new Date(today.getTime() - this.retentionDays * 24 * 60 * 60 * 1000))
      if (removed > 0) this.logger.log(`pruned ${removed} usage event(s) older than ${this.retentionDays} days`)
    } catch (cause) {
      this.logger.warn(`prune: ${cause instanceof Error ? cause.message : String(cause)}`)
    }
  }

  /** Mesh's rows for a window against ours; returns how many were corrected or added. */
  async reconcile(since: Date, until: Date): Promise<{ corrected: number; added: number }> {
    let corrected = 0
    let added = 0
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const { status, rows } = await this.usage.events({ since: since.toISOString(), until: until.toISOString(), limit: PAGE, offset: page * PAGE })
      if (status !== 200) {
        this.logger.warn(`reconcile: usage events HTTP ${status}`)
        break
      }
      for (const mesh of rows) {
        const result = await this.reconcileOne(mesh)
        if (result === 'corrected') corrected += 1
        if (result === 'added') added += 1
      }
      if (rows.length < PAGE) break
    }
    await this.compareTotals(since, until)
    if (corrected + added > 0) this.logger.log(`reconciled ${since.toISOString().slice(0, 10)}: ${corrected} corrected, ${added} added`)
    return { corrected, added }
  }

  private async reconcileOne(mesh: MeshUsageEvent): Promise<'corrected' | 'added' | 'unchanged' | 'skipped'> {
    if (!mesh.requestId || mesh.outcome === 'pending' || mesh.outcome === 'unknown') return 'skipped'
    const ours = await this.prisma.aiUsageEvent.findUnique({ where: { requestId: mesh.requestId } })
    if (ours) {
      const stated = mesh.costUsd === null ? null : new Prisma.Decimal(mesh.costUsd)
      const counted = ours.costSource === 'mesh' ? ours.costUsd : ours.estimatedCostUsd
      if (stated === null || (ours.costSource === 'mesh' && counted !== null && stated.equals(counted))) return 'unchanged'
      await this.recorder.settle(ours, mesh)
      return 'corrected'
    }
    // A row we never wrote. Only a user the tags name, and who exists, can own it.
    const userId = mesh.tags.userId
    if (!userId || !UUID.test(userId)) return 'skipped'
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true } })
    if (!user) return 'skipped'
    await this.recorder.recordReconciled(userId, mesh)
    return 'added'
  }

  /** Our day against Mesh's; off by more than a percent is worth a look in the log. */
  private async compareTotals(since: Date, until: Date): Promise<void> {
    const { status, totalCostUsd } = await this.usage.summary({ since: since.toISOString(), until: until.toISOString() })
    if (status !== 200 || totalCostUsd === null) return
    const theirs = new Prisma.Decimal(totalCostUsd)
    const ours =
      (await this.prisma.aiUsageDaily.aggregate({ where: { day: since }, _sum: { costUsd: true } }))._sum.costUsd ?? new Prisma.Decimal(0)
    const gap = ours.sub(theirs).abs()
    if (theirs.isZero() ? !gap.isZero() : gap.div(theirs).greaterThan(0.01)) {
      this.logger.warn(`usage for ${since.toISOString().slice(0, 10)}: ours $${ours.toFixed(6)} vs Mesh $${theirs.toFixed(6)}`)
    }
  }

  /** Events older than the cutoff whose day row exists — the day is what the dashboard reads from there on. */
  async prune(before: Date): Promise<number> {
    return this.prisma.$executeRaw`
      DELETE FROM "ai_usage_events" e
      WHERE e."createdAt" < ${before}
        AND e."status" <> 'pending'::"AiUsageStatus"
        AND EXISTS (
          SELECT 1 FROM "ai_usage_daily" d
          WHERE d."userId" = e."userId"
            AND d."day" = (e."createdAt" AT TIME ZONE 'UTC')::date
            AND d."feature" = e."feature"
            AND d."model" = COALESCE(e."model", e."modelRequested")
        )`
  }
}

function startOfUtcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()))
}
