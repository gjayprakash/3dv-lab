import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { Prisma } from '@prisma/client'
import { AiUsageEnricherService } from '../ai-usage-enricher.service'
import type { MeshUsageClient, MeshUsageEvent } from '../mesh-usage.client'
import { CTX, PARAMS, harness } from './fakes'

const MESH_ROW: MeshUsageEvent = {
  requestId: 'req_1',
  outcome: 'success',
  model: 'google/gemini-2.5-flash',
  modelRequested: 'google/gemini-2.5-flash',
  provider: 'google',
  httpStatus: 200,
  latencyMs: 900,
  providerLatencyMs: 850,
  platformLatencyMs: 50,
  ttftMs: 300,
  tokensPerSecond: 55.5,
  costUsd: '0.00025',
  platformFeeUsd: '0.00001',
  promptTokens: 100,
  completionTokens: 50,
  totalTokens: 150,
  imageTokens: null,
  imagesGenerated: null,
  fallbackTriggered: false,
  failureStage: null,
  errorCode: null,
  errorCategory: null,
  errorMessage: null,
  attemptNo: 1,
  isRetryAttempt: false,
  createdAt: null,
  tags: {},
}

function usageClient(answer: () => Promise<{ status: number; event: MeshUsageEvent | null }>): MeshUsageClient {
  return { configured: true, request: answer } as unknown as MeshUsageClient
}

describe('AiUsageEnricherService', () => {
  it('replaces the estimate with Mesh’s figure and moves only the difference through the day and the project', async () => {
    const h = harness()
    const { eventId } = await h.mesh.complete(CTX, PARAMS)
    const row = h.prisma.events.get(eventId as string)
    assert.ok(row)
    // Old enough to be asked about.
    row.completedAt = new Date(Date.now() - 60_000)
    h.rollups.length = 0
    h.prisma.projectUpdates.length = 0

    const enricher = new AiUsageEnricherService(h.prisma.asService(), usageClient(async () => ({ status: 200, event: MESH_ROW })), h.recorder)
    assert.equal(await enricher.enrich(), 1)

    assert.equal(row.costSource, 'mesh')
    assert.equal((row.costUsd as Prisma.Decimal).toString(), '0.00025')
    assert.equal((row.platformFeeUsd as Prisma.Decimal).toString(), '0.00001')
    assert.equal(row.provider, 'google')
    assert.equal(row.ttftMs, 300)
    assert.equal(row.tokensPerSecond, 55.5)
    // The estimate was 0.000155; the day's costUsd moves by the difference.
    assert.equal(h.rollups.length, 1)
    assert.equal(h.rollups[0]?.delta.costUsd?.toString(), '0.000095')
    assert.equal(h.rollups[0]?.delta.platformFeeUsd?.toString(), '0.00001')
    assert.equal(h.rollups[0]?.delta.requests, undefined)
    const update = h.prisma.projectUpdates[0] as { data: { aiRequests: { increment: number }; aiCostUsd: { increment: Prisma.Decimal } } }
    assert.equal(update.data.aiRequests.increment, 0)
    assert.equal(update.data.aiCostUsd.increment.toString(), '0.000095')
  })

  it('leaves a row Mesh still calls pending for the next tick, counting the attempt', async () => {
    const h = harness()
    const { eventId } = await h.mesh.complete(CTX, PARAMS)
    const row = h.prisma.events.get(eventId as string)
    assert.ok(row)
    row.completedAt = new Date(Date.now() - 60_000)

    const enricher = new AiUsageEnricherService(h.prisma.asService(), usageClient(async () => ({ status: 200, event: { ...MESH_ROW, outcome: 'pending', costUsd: null } })), h.recorder)
    await enricher.enrich()
    assert.equal(row.enrichAttempts, 1)
    assert.equal(row.costSource, 'estimate')
    await enricher.enrich()
    assert.equal(row.enrichAttempts, 2)
  })

  it('keeps the estimate for good once Mesh has had a day and still knows nothing', async () => {
    const h = harness()
    const { eventId } = await h.mesh.complete(CTX, PARAMS)
    const row = h.prisma.events.get(eventId as string)
    assert.ok(row)
    row.completedAt = new Date(Date.now() - 25 * 60 * 60 * 1000)

    const enricher = new AiUsageEnricherService(h.prisma.asService(), usageClient(async () => ({ status: 404, event: null })), h.recorder)
    await enricher.enrich()
    assert.equal(row.costSource, 'estimate_final')
  })

  it('never lets a failing lookup out of the tick', async () => {
    const h = harness()
    const { eventId } = await h.mesh.complete(CTX, PARAMS)
    const row = h.prisma.events.get(eventId as string)
    assert.ok(row)
    row.completedAt = new Date(Date.now() - 60_000)
    const enricher = new AiUsageEnricherService(
      h.prisma.asService(),
      usageClient(async () => {
        throw new Error('gateway unreachable')
      }),
      h.recorder,
    )
    await enricher.tick()
    assert.equal(row.enrichAttempts, 1)
  })
})
