import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { Prisma } from '@prisma/client'
import { MeshPricingService } from '../mesh-pricing.service'
import type { MeshUsageClient } from '../mesh-usage.client'
import { harness } from './fakes'

/** `/models` as the gateway answers it: token prices for text models, per-image prices for image models, nothing for some. */
const MODELS_BODY = {
  data: [
    { id: 'openai/gpt-5.6-luna', pricing: { prompt_usd_per_1m: '2', completion_usd_per_1m: '12' } },
    { id: 'black-forest-labs/flux.1-kontext-dev', pricing: { prompt_usd_per_1m: null, completion_usd_per_1m: null, image_output_usd_per_image: '0.00953674' } },
    { id: 'alibaba/qwen-image-2512', pricing: { prompt_usd_per_1m: null, completion_usd_per_1m: null, image_output_usd_per_image: null, image_output_usd_per_image_1k: '0.0051' } },
    { id: 'ai21/jamba-large-1.7', pricing: { prompt_usd_per_1m: null, completion_usd_per_1m: null, image_output_usd_per_image: null } },
    // Token-priced image models: the flat "per image" figure is a token artefact; only the sized figure means dollars.
    { id: 'google/gemini-2.5-flash-image', pricing: { pricing_unit: 'per_1m_tokens', prompt_usd_per_1m: '0.3', completion_usd_per_1m: '2.5', image_output_usd_per_image: '30.00000000', image_output_usd_per_image_1k: '0.039' } },
    { id: 'openai/gpt-image-1-mini', pricing: { pricing_unit: 'per_1m_tokens', prompt_usd_per_1m: '2', completion_usd_per_1m: '0', image_output_usd_per_image: '8.00000000', image_output_usd_per_image_1k: null } },
  ],
}

/** A price list loaded from a canned answer, the way `refresh()` loads it from the gateway. */
async function loaded(): Promise<MeshPricingService> {
  const usage = { configured: true, models: async () => ({ status: 200, body: MODELS_BODY }) } as unknown as MeshUsageClient
  const service = new MeshPricingService(usage)
  await service.refresh()
  return service
}

describe('per-image prices on the list', () => {
  it('keeps an image model that has no token prices at all', async () => {
    const service = await loaded()
    assert.equal(service.imagePrice('black-forest-labs/flux.1-kontext-dev')?.toString(), '0.00953674')
  })

  it('falls back to the 1k-size price when the flat figure is missing', async () => {
    const service = await loaded()
    assert.equal(service.imagePrice('alibaba/qwen-image-2512')?.toString(), '0.0051')
  })

  it('ignores the flat per-image figure of a token-priced model and takes the sized one — or nothing', async () => {
    const service = await loaded()
    assert.equal(service.imagePrice('google/gemini-2.5-flash-image')?.toString(), '0.039', 'not thirty dollars a picture')
    assert.equal(service.imagePrice('openai/gpt-image-1-mini'), null, 'no sized figure, so unpriced rather than wrong')
  })

  it('still prices text models by token, and knows they have no image price', async () => {
    const service = await loaded()
    assert.equal(service.estimate('openai/gpt-5.6-luna', 1_000_000, 0).usd?.toString(), '2')
    assert.equal(service.imagePrice('openai/gpt-5.6-luna'), null)
  })

  it('drops a model that is priced neither way, and answers null for it', async () => {
    const service = await loaded()
    assert.equal(service.imagePrice('ai21/jamba-large-1.7'), null)
    assert.equal(service.estimate('ai21/jamba-large-1.7', 10, 10).usd, null)
  })

  it('accepts a per-image price through setPrices too', () => {
    const service = new MeshPricingService(new (class { configured = false })() as unknown as MeshUsageClient)
    service.setPrices([['x/edit', { promptUsdPer1m: '0', completionUsdPer1m: '0', imageOutputUsd: '0.03' }]])
    assert.equal(service.imagePrice('x/edit')?.toString(), '0.03')
  })
})

describe('a metered image render', () => {
  it('records the caller’s per-image cost on the row instead of nothing', async () => {
    const { mesh, prisma } = harness()
    const { result, eventId } = await mesh.meterImages(
      { userId: 'user-1', feature: 'visualise', purpose: 'render' },
      'black-forest-labs/flux.1-kontext-dev',
      { n: 4 },
      async () => ({ result: 'four pictures', images: 4, costUsd: new Prisma.Decimal('0.0095').mul(4) }),
    )
    assert.equal(result, 'four pictures')
    assert.ok(eventId)
    const row = prisma.events.get(eventId!)!
    assert.equal(row.status, 'success')
    assert.equal(row.feature, 'visualise')
    assert.equal(row.purpose, 'render')
    assert.equal(row.imagesGenerated, 4)
    assert.equal(String(row.estimatedCostUsd), '0.038')
  })

  it('leaves the cost open when the provider is not on the list, rather than writing zero', async () => {
    const { mesh, prisma } = harness()
    const { eventId } = await mesh.meterImages({ userId: 'user-1', feature: 'visualise', purpose: 'render' }, 'unlisted/model', {}, async () => ({ result: null, images: 1, costUsd: null }))
    const row = prisma.events.get(eventId!)!
    assert.equal(row.status, 'success')
    assert.equal(row.estimatedCostUsd, null)
  })

  it('still writes a failed row when the render throws', async () => {
    const { mesh, prisma } = harness()
    await assert.rejects(
      mesh.meterImages({ userId: 'user-1', feature: 'visualise', purpose: 'render' }, 'm', {}, async () => {
        throw new Error('gpu on fire')
      }),
      /gpu on fire/,
    )
    const row = [...prisma.events.values()][0]!
    assert.equal(row.status, 'error')
    assert.equal(row.errorMessage, 'gpu on fire')
  })
})
