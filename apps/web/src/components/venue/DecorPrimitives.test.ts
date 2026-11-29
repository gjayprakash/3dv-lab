import { describe, expect, it } from 'vitest'
import { DECOR_PRIMITIVE_KINDS } from '@venue/shared'
import { PRIMITIVE_NATIVE } from './DecorPrimitives'

describe('PRIMITIVE_NATIVE', () => {
  it('gives every stand-in a size to be scaled from', () => {
    // A missing entry divides by undefined, and the piece vanishes into a NaN
    // transform rather than drawing wrong — so this is the load-bearing one.
    for (const kind of DECOR_PRIMITIVE_KINDS) {
      expect(PRIMITIVE_NATIVE[kind], `no native size for ${kind}`).toBeDefined()
      for (const side of PRIMITIVE_NATIVE[kind]) expect(side).toBeGreaterThan(0)
    }
    expect(Object.keys(PRIMITIVE_NATIVE).sort()).toEqual([...DECOR_PRIMITIVE_KINDS].sort())
  })
})
