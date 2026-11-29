import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { AiUsageReceipt as Receipt } from '@venue/shared'
import { AiUsageReceipt } from './AiUsageReceipt'

const RECEIPT: Receipt = {
  eventId: 'evt-1',
  feature: 'decorate',
  model: 'google/gemini-2.5-flash',
  promptTokens: 4000,
  completionTokens: 812,
  totalTokens: 4812,
  latencyMs: 6120,
  estimatedCostUsd: '0.0042',
  costUsd: null,
  costSource: 'estimate',
  status: 'success',
  attempts: [{ attemptNo: 1, model: 'google/gemini-2.5-flash', status: 'success', totalTokens: 4812, estimatedCostUsd: '0.0042' }],
}

describe('AiUsageReceipt', () => {
  it('reads as one line with an approximate cost while the estimate stands', () => {
    const html = renderToStaticMarkup(<AiUsageReceipt receipt={RECEIPT} />)
    expect(html).toContain('gemini-2.5-flash')
    expect(html).toContain('4,812 tokens')
    expect(html).toContain('≈ $0.0042')
    expect(html).toContain('6.1 s')
    expect(html).not.toContain('text-red-300')
  })

  it('drops the ≈ once Mesh has confirmed the charge', () => {
    const html = renderToStaticMarkup(<AiUsageReceipt receipt={{ ...RECEIPT, costUsd: '0.0041', costSource: 'mesh' }} />)
    expect(html).toContain('$0.0041')
    expect(html).not.toContain('≈')
  })

  it('goes red for a call that failed, and says how', () => {
    const html = renderToStaticMarkup(
      <AiUsageReceipt
        receipt={{ ...RECEIPT, status: 'rejected', totalTokens: 0, estimatedCostUsd: null, attempts: [{ ...RECEIPT.attempts[0]!, status: 'rejected', totalTokens: 0, estimatedCostUsd: null }] }}
        failed
      />,
    )
    expect(html).toContain('text-red-300')
    expect(html).toContain('rejected')
  })

  it('counts the attempts when a fallback doubled the call', () => {
    const html = renderToStaticMarkup(
      <AiUsageReceipt receipt={{ ...RECEIPT, attempts: [...RECEIPT.attempts, { attemptNo: 2, model: 'openai/gpt-4o-mini', status: 'success', totalTokens: 900, estimatedCostUsd: null }] }} />,
    )
    expect(html).toContain('2 attempts')
    expect(html).toContain('Attempt 2: gpt-4o-mini')
  })

  it('renders nothing without a receipt', () => {
    expect(renderToStaticMarkup(<AiUsageReceipt receipt={null} />)).toBe('')
  })
})
