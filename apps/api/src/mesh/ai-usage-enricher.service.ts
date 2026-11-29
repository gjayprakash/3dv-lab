import { Injectable, Logger } from '@nestjs/common'
import { Interval } from '@nestjs/schedule'
import type { AiUsageEvent } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { AiUsageRecorder } from './ai-usage-recorder.service'
import { MeshUsageClient } from './mesh-usage.client'

const TICK_MS = 30_000
const BATCH = 50
/** Mesh writes its usage row a beat after answering; asking sooner is a wasted call. */
const SETTLE_MS = 5_000
/** Past this, a row Mesh still has no record of is one it never will. */
const GIVE_UP_MS = 24 * 60 * 60 * 1000
const MAX_ATTEMPTS = 50

/**
 * Replaces estimates with Mesh's figures.
 *
 * The receipt a user sees is priced from the model list the moment the call
 * returns; Mesh's own record — the real charge, the provider, its latencies —
 * is written on its side shortly after. This asks for it, a batch every half
 * minute, oldest first, one request at a time so a slow gateway costs one
 * tick and not a pile-up. A row still `pending` on Mesh's side is asked again
 * next tick; one Mesh has never heard of after a day keeps its estimate for
 * good. Nothing in here can throw out of the interval.
 */
@Injectable()
export class AiUsageEnricherService {
  private readonly logger = new Logger(AiUsageEnricherService.name)
  private running = false

  constructor(
    private readonly prisma: PrismaService,
    private readonly usage: MeshUsageClient,
    private readonly recorder: AiUsageRecorder,
  ) {}

  @Interval(TICK_MS)
  async tick(): Promise<void> {
    if (this.running || !this.usage.configured) return
    this.running = true
    try {
      await this.enrich()
    } catch (cause) {
      this.logger.warn(`enrich: ${cause instanceof Error ? cause.message : String(cause)}`)
    } finally {
      this.running = false
    }
  }

  /** One batch. Returns how many rows were looked up, for tests and logs. */
  async enrich(now: Date = new Date()): Promise<number> {
    const rows = await this.prisma.aiUsageEvent.findMany({
      where: {
        requestId: { not: null },
        costSource: 'estimate',
        completedAt: { lt: new Date(now.getTime() - SETTLE_MS) },
        enrichAttempts: { lt: MAX_ATTEMPTS },
      },
      orderBy: { completedAt: 'asc' },
      take: BATCH,
    })
    for (const row of rows) await this.enrichOne(row, now)
    return rows.length
  }

  private async enrichOne(row: AiUsageEvent, now: Date): Promise<void> {
    const requestId = row.requestId as string
    const age = now.getTime() - (row.completedAt ?? row.createdAt).getTime()
    let looked: Awaited<ReturnType<MeshUsageClient['request']>>
    try {
      looked = await this.usage.request(requestId)
    } catch (cause) {
      this.logger.warn(`enrich ${requestId}: ${cause instanceof Error ? cause.message : String(cause)}`)
      await this.recorder.bumpEnrichAttempts(row.id)
      return
    }

    if (looked.status === 404 || looked.event?.outcome === 'unknown') {
      if (age > GIVE_UP_MS) await this.recorder.markFinal(row.id)
      else await this.recorder.bumpEnrichAttempts(row.id)
      return
    }
    if (looked.status !== 200 || !looked.event || looked.event.outcome === 'pending') {
      await this.recorder.bumpEnrichAttempts(row.id)
      return
    }
    await this.recorder.settle(row, looked.event)
  }
}
