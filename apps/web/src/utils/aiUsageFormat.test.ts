import { describe, expect, it } from 'vitest'
import { formatDelta, formatLatency, formatUsd, shortModel } from './aiUsageFormat'

describe('aiUsageFormat', () => {
  it('shows enough decimals that a fraction of a cent is not "free"', () => {
    expect(formatUsd('0.00412')).toBe('$0.0041')
    expect(formatUsd('0.25')).toBe('$0.250')
    expect(formatUsd('12.5')).toBe('$12.50')
    expect(formatUsd('0')).toBe('$0.00')
    expect(formatUsd('0.004', true)).toBe('≈ $0.0040')
    expect(formatUsd(null)).toBe('—')
  })

  it('formats latency in the unit a reader would pick', () => {
    expect(formatLatency(820)).toBe('820 ms')
    expect(formatLatency(6120)).toBe('6.1 s')
    expect(formatLatency(null)).toBe('—')
  })

  it('describes a change against the previous window', () => {
    expect(formatDelta(12, 10)).toEqual({ text: '+20%', direction: 'up' })
    expect(formatDelta(8, 10)).toEqual({ text: '−20%', direction: 'down' })
    expect(formatDelta(10, 10)).toEqual({ text: 'no change', direction: 'flat' })
    expect(formatDelta(3, 0)).toEqual({ text: 'new', direction: 'up' })
    expect(formatDelta(3, null)).toBeNull()
  })

  it('strips the vendor from a model id', () => {
    expect(shortModel('google/gemini-2.5-flash')).toBe('gemini-2.5-flash')
    expect(shortModel('gpt-4o')).toBe('gpt-4o')
  })
})
