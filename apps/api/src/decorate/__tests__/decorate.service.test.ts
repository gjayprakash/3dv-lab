import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { ChatCompletion } from 'openai/resources/chat/completions'
import type { MeshService } from '../../mesh/mesh.service'
import { completion } from '../../mesh/__tests__/fakes'
import type { StorageService } from '../../storage/storage.service'
import type { DecorateRequestDto } from '../decorate.dto'
import { DecorateService } from '../decorate.service'

interface FakeStylist {
  readonly mesh: MeshService
  /** The brief the last call carried, as the model saw it. */
  readonly sent: () => Record<string, unknown>
  /** Every call's request parameters, in order. */
  readonly calls: Record<string, unknown>[]
  /** Every reason a call was marked unusable, in order. */
  readonly invalid: string[]
}

/** A stylist that answers each call with the next response handed to it, and records what it was asked. */
function meshAnswering(...responses: ChatCompletion[]): FakeStylist {
  let lastText = ''
  const calls: Record<string, unknown>[] = []
  const invalid: string[] = []
  const queue = [...responses]
  const mesh = {
    model: (_key: string, fallback: string) => fallback,
    ensureConfigured: () => undefined,
    complete: async (_ctx: unknown, params: Record<string, unknown> & { messages: { content: unknown }[] }) => {
      calls.push(params)
      const user = params.messages[1]?.content
      const part = Array.isArray(user) ? (user[0] as { text?: string }) : null
      lastText = part?.text ?? ''
      const response = queue.shift()
      if (!response) throw new Error('no more answers')
      return { response, eventId: `evt-${calls.length}` }
    },
    markInvalidOutput: async (_id: string, reason: string) => {
      invalid.push(reason)
    },
    receipt: async () => null,
  }
  return { mesh: mesh as unknown as MeshService, sent: () => JSON.parse(lastText) as Record<string, unknown>, calls, invalid }
}

/** A reply the cap cut short, the way Gemini 2.5 Flash did at 1,200 tokens. */
function cutOff(): ChatCompletion {
  const base = completion('{"styleName": "Ink')
  return {
    ...base,
    choices: [{ ...(base.choices[0] as ChatCompletion.Choice), finish_reason: 'length' }],
    usage: { prompt_tokens: 1816, completion_tokens: 1185, total_tokens: 3001, ...({ output_tokens_details: { reasoning_tokens: 1151 } } as object) },
  }
}

/** A board with black in it, so the gate has something to catch. */
function request(notes?: string): DecorateRequestDto {
  return {
    brief: {
      bounds: {},
      walls: [{ id: 'w1' }],
      axis: {},
      openRect: {},
      palette: [
        { hex: '#0a0a0a', weight: 0.5 },
        { hex: '#f6efe3', weight: 0.5 },
      ],
      moodBoardImage: null,
      catalogue: [
        { id: 'round-table', name: 'Round table', category: 'tables', mount: 'floor' },
        { id: 'drape-panel', name: 'Drape', category: 'fabric', mount: 'wall' },
      ],
      summary: { areaM2: 400 },
    },
    layout: 'reception',
    density: 'balanced',
    seed: 1,
    ...(notes ? { notes } : {}),
  } as unknown as DecorateRequestDto
}

const BLACK_PLAN = {
  styleName: 'Ink and Ivory',
  rationale: 'As asked.',
  focalWall: 'auto',
  surfaces: { floor: '#000000', ceiling: '#ffffff', walls: '#ffffff', focalWall: '#000000', textureFocalWall: false },
  zones: [
    { type: 'tableGrid', decorId: 'round-table', companionDecorId: '', centerpieceDecorId: '', count: 0, spacing: 0, colors: { fabricColor: '#ffffff', frameColor: '#000000', accentColor: '#000000' }, lightIntensity: 0, anchor: 'none' },
  ],
}

const CALLER = { userId: 'user-1', sessionId: null, purpose: 'plan' } as const

/**
 * The stylist asks storage one question — whether a mood board image is one
 * of ours, since a gateway fetches whatever URL it is handed. These briefs
 * carry no image, so the answer never matters; it exists to satisfy the
 * constructor.
 */
const STORAGE = { owns: () => false } as unknown as StorageService

describe('DecorateService — the notes outrank the house style', () => {
  it('keeps black when the notes ask for it, and gives the model the colours it named', async () => {
    const { mesh, sent } = meshAnswering(completion(JSON.stringify(BLACK_PLAN)))
    const { plan } = await new DecorateService(mesh, STORAGE).plan(CALLER, request('make the venue white and black'))

    const asked = sent()
    assert.deepEqual(asked.requestedColours, [
      { name: 'white', hex: '#ffffff' },
      { name: 'black', hex: '#111111' },
    ])
    assert.deepEqual(asked.palette, ['#0a0a0a', '#f6efe3', '#ffffff', '#111111'])

    // #000000 snapped to the board's own black, and the gate let it stand.
    assert.equal(plan.surfaces.floor, '#0a0a0a')
    assert.equal(plan.surfaces.walls, '#ffffff')
    assert.equal(plan.zones[0]?.colors.frameColor, '#0a0a0a')
    assert.equal(plan.styleName, 'Ink and Ivory')
  })

  it('still replaces black when nobody asked for it', async () => {
    const { mesh, sent } = meshAnswering(completion(JSON.stringify(BLACK_PLAN)))
    const { plan } = await new DecorateService(mesh, STORAGE).plan(CALLER, request('more florals'))

    assert.deepEqual(sent().requestedColours, [])
    assert.deepEqual(sent().palette, ['#0a0a0a', '#f6efe3'])
    // Near-black is replaced with the wedding colour for its role.
    assert.equal(plan.surfaces.floor, '#7a1f2b')
    assert.equal(plan.zones[0]?.colors.frameColor, '#9a7b2f')
    // White is not in this board's palette, so it snapped to the nearest swatch.
    assert.equal(plan.surfaces.walls, '#f6efe3')
  })

  it('designs from nothing when there is no base: the request carries none', async () => {
    const { mesh, sent } = meshAnswering(completion(JSON.stringify(BLACK_PLAN)))
    await new DecorateService(mesh, STORAGE).plan(CALLER, request())
    assert.equal(sent().base, undefined)
  })
})

describe('DecorateService — the token cap', () => {
  it('leaves room for a thinking model to think and still answer', async () => {
    const stylist = meshAnswering(completion(JSON.stringify(BLACK_PLAN)))
    await new DecorateService(stylist.mesh, STORAGE).plan(CALLER, request())
    assert.equal(stylist.calls[0]?.max_tokens, 16000)
    assert.equal(stylist.calls[0]?.reasoning_effort, undefined)
  })

  it('names a reply the cap cut short for what it is, then tries the fallback', async () => {
    const stylist = meshAnswering(cutOff(), completion(JSON.stringify(BLACK_PLAN), 'openai/gpt-4.1-mini'))
    const { plan } = await new DecorateService(stylist.mesh, STORAGE).plan(CALLER, request())
    assert.equal(plan.styleName, 'Ink and Ivory')
    assert.equal(stylist.calls.length, 2)
    assert.equal(stylist.calls[0]?.model, 'openai/gpt-5.6-luna')
    assert.equal(stylist.calls[1]?.model, 'google/gemini-3.1-flash-lite')
    assert.deepEqual(stylist.invalid, ['The answer was cut off at the token cap after 1185 completion tokens, 1151 of them reasoning.'])
  })
})
