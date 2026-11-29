import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import OpenAI from 'openai'
import { Prisma } from '@prisma/client'
import { CTX, PARAMS, harness } from './fakes'

describe('MeshService.complete', () => {
  it('writes one row for a success: tokens, the estimate, the request id, and the day and project rolled up', async () => {
    const h = harness()
    const { response, eventId } = await h.mesh.complete(CTX, PARAMS)

    assert.equal(response.model, 'google/gemini-2.5-flash')
    assert.ok(eventId)
    assert.equal(h.prisma.events.size, 1)
    const row = h.prisma.events.get(eventId as string)
    assert.ok(row)
    assert.equal(row.status, 'success')
    assert.equal(row.feature, 'decorate')
    assert.equal(row.purpose, 'plan')
    assert.equal(row.projectId, 'project-1')
    assert.equal(row.sessionId, 'tab-1')
    assert.equal(row.promptTokens, 100)
    assert.equal(row.completionTokens, 50)
    assert.equal(row.totalTokens, 150)
    assert.equal(row.cachedTokens, 20)
    assert.equal(row.imageCount, 1)
    assert.equal(row.requestId, 'req_1')
    // (0.30 × 100 + 2.50 × 50) / 1e6
    assert.equal((row.estimatedCostUsd as Prisma.Decimal).toString(), '0.000155')
    assert.deepEqual(row.pricingSnapshot, { promptUsdPer1m: '0.3', completionUsdPer1m: '2.5' })
    assert.ok((row.latencyMs as number) >= 0)
    assert.ok(row.completedAt instanceof Date)

    // The request carried its tags and an anonymous id, never the user id as such.
    const sent = h.openai.lastParams as unknown as Record<string, unknown>
    assert.deepEqual(sent.tags, { feature: 'decorate', purpose: 'plan', userId: 'user-1', projectId: 'project-1', attempt: '1' })
    assert.equal(typeof sent.safety_identifier, 'string')
    assert.equal((sent.safety_identifier as string).length, 32)
    assert.notEqual(sent.safety_identifier, 'user-1')

    assert.equal(h.rollups.length, 1)
    const [{ key, delta }] = h.rollups
    assert.deepEqual(key, { userId: 'user-1', day: new Date().toISOString().slice(0, 10), feature: 'decorate', model: 'google/gemini-2.5-flash' })
    assert.equal(delta.requests, 1)
    assert.equal(delta.succeeded, 1)
    assert.equal(delta.totalTokens, 150)
    assert.equal(delta.estimatedCostUsd?.toString(), '0.000155')

    assert.equal(h.prisma.projectUpdates.length, 1)
    const update = h.prisma.projectUpdates[0] as { where: { id: string }; data: { aiRequests: { increment: number }; aiCostUsd: { increment: Prisma.Decimal } } }
    assert.equal(update.where.id, 'project-1')
    assert.equal(update.data.aiRequests.increment, 1)
    assert.equal(update.data.aiCostUsd.increment.toString(), '0.000155')
  })

  it('records a 429 as rejected, with the error fields, and rethrows the very same error', async () => {
    const h = harness()
    const error = new OpenAI.APIError(
      429,
      { code: 'rate_limited', type: 'rate_limit_error', message: 'slow down' },
      'slow down',
      new Headers({ 'x-request-id': 'req_429' }),
    )
    h.openai.error = error

    await assert.rejects(h.mesh.complete(CTX, PARAMS), (thrown: unknown) => thrown === error)

    const row = [...h.prisma.events.values()][0]
    assert.ok(row)
    assert.equal(row.status, 'rejected')
    assert.equal(row.httpStatus, 429)
    assert.equal(row.errorCode, 'rate_limited')
    assert.equal(row.errorCategory, 'rate_limit_error')
    assert.equal(row.requestId, 'req_429')
    assert.match(row.errorMessage as string, /slow down/)
    assert.equal(row.promptTokens, undefined)
    assert.equal(h.rollups[0]?.delta.failed, 1)
    assert.equal(h.rollups[0]?.delta.requests, 1)
    assert.equal(h.rollups[0]?.key.model, 'google/gemini-2.5-flash')
  })

  it('records a timeout as timeout', async () => {
    const h = harness()
    h.openai.error = new OpenAI.APIConnectionTimeoutError()
    await assert.rejects(h.mesh.complete(CTX, PARAMS))
    const row = [...h.prisma.events.values()][0]
    assert.equal(row?.status, 'timeout')
    assert.equal(row?.errorCategory, 'connection')
    assert.equal(row?.httpStatus, null)
  })

  it('markInvalidOutput flips a success to invalid_output and moves it from succeeded to failed', async () => {
    const h = harness()
    const { eventId } = await h.mesh.complete(CTX, PARAMS)
    await h.mesh.markInvalidOutput(eventId, 'The answer was not JSON.')
    const row = h.prisma.events.get(eventId as string)
    assert.equal(row?.status, 'invalid_output')
    assert.equal(row?.errorMessage, 'The answer was not JSON.')
    // Tokens and the estimate stay: it was paid for.
    assert.equal(row?.totalTokens, 150)
    assert.equal(h.rollups.length, 2)
    assert.deepEqual(h.rollups[1]?.delta, { succeeded: -1, failed: 1 })
    assert.deepEqual(h.rollups[1]?.key, h.rollups[0]?.key)
  })

  it('rolls two calls on one day into the same day row, adding up', async () => {
    const h = harness()
    await h.mesh.complete(CTX, PARAMS)
    h.openai.error = new OpenAI.APIError(500, { code: 'upstream', type: 'server_error', message: 'boom' }, 'boom', new Headers())
    await assert.rejects(h.mesh.complete({ ...CTX, attemptNo: 2, isRetry: true, purpose: 'plan-fallback' }, PARAMS))

    assert.equal(h.rollups.length, 2)
    assert.deepEqual(h.rollups[0]?.key, h.rollups[1]?.key)
    const sum = (pick: (delta: (typeof h.rollups)[number]['delta']) => number | undefined): number =>
      h.rollups.reduce((total, { delta }) => total + (pick(delta) ?? 0), 0)
    assert.equal(sum((delta) => delta.requests), 2)
    assert.equal(sum((delta) => delta.succeeded), 1)
    assert.equal(sum((delta) => delta.failed), 1)
    assert.equal(sum((delta) => delta.totalTokens), 150)
    assert.equal(h.prisma.projectUpdates.length, 2)
  })

  it('still answers when the database refuses the row', async () => {
    const h = harness()
    h.prisma.failCreate = true
    const { response, eventId } = await h.mesh.complete(CTX, PARAMS)
    assert.equal(response.choices[0]?.message.content, '{"ok":true}')
    assert.equal(eventId, null)
    assert.equal(h.prisma.events.size, 0)
    // No row, but the day and the project still count the call.
    assert.equal(h.rollups.length, 1)
    assert.equal(await h.mesh.receipt([eventId]), null)
  })

  it('builds a receipt across attempts, summed, with the last attempt as its id', async () => {
    const h = harness()
    const first = await h.mesh.complete(CTX, PARAMS)
    await h.mesh.markInvalidOutput(first.eventId, 'not JSON')
    const second = await h.mesh.complete({ ...CTX, attemptNo: 2, isRetry: true, purpose: 'plan-fallback' }, { ...PARAMS, model: 'openai/gpt-4o-mini' })
    const receipt = await h.mesh.receipt([first.eventId, second.eventId])
    assert.ok(receipt)
    assert.equal(receipt.eventId, second.eventId)
    assert.equal(receipt.totalTokens, 300)
    assert.equal(receipt.attempts.length, 2)
    assert.equal(receipt.attempts[0]?.status, 'invalid_output')
    assert.equal(receipt.attempts[1]?.attemptNo, 2)
    assert.equal(receipt.costSource, 'estimate')
    // The fallback model is not on the price list, so only the first attempt is priced.
    assert.equal(receipt.estimatedCostUsd, '0.000155')
    assert.equal(receipt.costUsd, null)
  })
})
