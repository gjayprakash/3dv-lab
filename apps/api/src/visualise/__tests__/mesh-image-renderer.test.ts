import assert from 'node:assert/strict'
import { afterEach, describe, it } from 'node:test'
import { ConfigService } from '@nestjs/config'
import sharp from 'sharp'
import { harness } from '../../mesh/__tests__/fakes'
import { MESH_API_VERSION, MeshImageRenderer, capReferences } from '../mesh-image-renderer'
import type { RenderReference } from '../renderer'

/** A renderer on a known model, with what it sends captured and a small answer back in the shape asked for. */
function rig(model: string, answer?: { width: number; height: number }): { renderer: MeshImageRenderer; sent: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] } {
  const { mesh, pricing } = harness()
  pricing.setPrices([[model, { promptUsdPer1m: '0', completionUsdPer1m: '0', imageOutputUsd: '0.067' }]])
  const renderer = new MeshImageRenderer(new ConfigService({ MESH_API_KEY: 'key-1', MESH_BASE_URL: 'https://gateway.test/v1', MESH_VISUALISE_RENDER_MODEL: model }), mesh)
  const sent: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = []
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    sent.push({ url: String(url), headers: init?.headers as Record<string, string>, body: JSON.parse(String(init?.body)) as Record<string, unknown> })
    const picture = await sharp({ create: { width: answer?.width ?? 60, height: answer?.height ?? 40, channels: 3, background: '#a52a2a' } }).jpeg().toBuffer()
    return new Response(JSON.stringify({ data: [{ b64_json: picture.toString('base64'), seed: 7 }] }), { status: 200 })
  }) as typeof fetch
  return { renderer, sent }
}

async function picture(width: number, height: number, background: string): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background } }).jpeg().toBuffer()
}

describe('MeshImageRenderer', () => {
  const realFetch = globalThis.fetch
  afterEach(() => {
    globalThis.fetch = realFetch
  })

  it('sends the venue alone as a plain edit, in its own shape, with the negative folded into the prompt', async () => {
    const { renderer, sent } = rig('google/gemini-3.1-flash-image')
    await renderer.render({ venue: await picture(60, 40, '#888'), references: [], prompt: 'Add marigolds.', negative: 'no people', count: 2, aspect: { width: 1536, height: 1024 } })
    const { url, headers, body } = sent[0]!
    assert.match(url, /\/images\/edits$/)
    assert.equal(headers['X-Mesh-Version'], MESH_API_VERSION)
    assert.equal(typeof body.image, 'string')
    assert.match(String(body.image), /^data:image\/jpeg;base64,/)
    assert.equal('operation' in body, false, 'the default operation: the single-picture path every look before took')
    assert.equal('reference_images' in body, false)
    assert.equal(body.aspect_ratio, '3:2')
    assert.equal(body.response_format, 'b64_json')
    assert.equal(body.prompt, 'Add marigolds.\n\nAvoid: no people')
    // One picture per request: two looks are two calls of n: 1, never one call of n: 2.
    assert.equal(sent.length, 2)
    assert.ok(sent.every((call) => call.body.n === 1))
  })

  it('gives each look its own seed from the one it was handed', async () => {
    const { renderer, sent } = rig('google/gemini-3.1-flash-image')
    const result = await renderer.render({ venue: await picture(60, 40, '#888'), references: [], prompt: 'Add marigolds.', count: 3, seed: 40, aspect: { width: 60, height: 40 } })
    assert.deepEqual(sent.map((call) => call.body.seed).sort(), [40, 41, 42])
    assert.equal(result.images.length, 3)
  })

  it('sends the venue as the picture being edited and the references beside it, board page first', async () => {
    const { renderer, sent } = rig('google/gemini-3.1-flash-image')
    const venue = await picture(60, 40, '#101010')
    const board = await picture(30, 30, '#f0f0f0')
    const lantern = await picture(20, 20, '#c9a227')
    await renderer.render({
      venue,
      references: [
        { role: 'style', name: 'the mood board', image: board },
        { role: 'object', name: 'brass lantern', image: lantern },
      ],
      prompt: 'Dress the venue.',
      count: 1,
      aspect: { width: 1536, height: 1024 },
    })
    const { url, body } = sent[0]!
    assert.match(url, /\/images\/edits$/)
    assert.equal('operation' in body, false, 'the default edit: it kept the architecture where mix moved it')
    const decode = (data: string): Buffer => Buffer.from(String(data).replace(/^data:image\/jpeg;base64,/, ''), 'base64')
    // `image` is the venue — the picture being edited, whose frame the output follows.
    const edited = await sharp(decode(body.image as string)).stats()
    assert.ok((edited.channels[0]?.mean ?? 255) < 40, 'the venue (dark) is the image being edited')
    const references = body.reference_images as string[]
    assert.equal(references.length, 2)
    const first = await sharp(decode(references[0]!)).stats()
    assert.ok((first.channels[0]?.mean ?? 0) > 200, 'the board (light) is the first reference')
    assert.equal(body.aspect_ratio, '3:2')
  })

  it('snaps the venue’s shape to one the model makes, and crops the answer back to the venue’s exact ratio', async () => {
    // A 4:3 answer to a 3:2 venue: the model was asked for 3:2 and answered 4:3 anyway; the look comes back 3:2.
    const { renderer, sent } = rig('google/gemini-3.1-flash-image', { width: 400, height: 300 })
    const result = await renderer.render({ venue: await picture(60, 40, '#888'), references: [], prompt: 'Add marigolds.', count: 1, aspect: { width: 1500, height: 1000 } })
    assert.equal(sent[0]!.body.aspect_ratio, '3:2')
    const meta = await sharp(result.images[0]!.buffer).metadata()
    assert.equal(meta.width, 400)
    assert.equal(meta.height, 267)
    // Never letterboxed: the answer was cut, not padded.
    assert.ok(Math.abs(meta.width! / meta.height! - 1.5) < 0.01)
  })

  it('reads the pictures back with their seeds and prices them from the list', async () => {
    const { renderer } = rig('google/gemini-3.1-flash-image')
    const result = await renderer.render({ venue: await picture(60, 40, '#888'), references: [], prompt: 'Add marigolds and garlands on the stage.', count: 1, aspect: { width: 60, height: 40 } })
    assert.equal(result.images.length, 1)
    assert.equal(result.images[0]?.seed, 7)
    assert.equal(result.costUsd?.toString(), '0.067')
    assert.equal(result.provider, 'mesh')
  })
})

describe('capReferences', () => {
  const ref = (role: RenderReference['role'], name: string): RenderReference => ({ role, name, image: Buffer.alloc(0) })

  it('keeps the first twelve in the worker’s order, so the board pages are never the ones dropped', () => {
    const many = [...Array.from({ length: 6 }, (_, i) => ref('style', `page ${i + 1}`)), ...Array.from({ length: 8 }, (_, i) => ref('object', `piece ${i + 1}`))]
    const kept = capReferences(many)
    assert.equal(kept.length, 12)
    assert.equal(kept[0]?.name, 'page 1')
    assert.equal(kept[11]?.name, 'piece 6')
  })
})

describe('contactSheet', () => {
  it('lays several pages out as one picture and hands a single page back shrunk', async () => {
    const { contactSheet } = await import('../render-images')
    const pages = await Promise.all(['#a00', '#0a0', '#00a'].map((background) => sharp({ create: { width: 300, height: 200, channels: 3, background } }).jpeg().toBuffer()))
    const sheet = await contactSheet(pages)
    const meta = await sharp(sheet).metadata()
    assert.ok((meta.width ?? 0) >= 1000 && (meta.width ?? 0) <= 1024, `sheet is ${meta.width} wide`)
    const one = await contactSheet([pages[0]!])
    assert.deepEqual(await sharp(one).metadata().then((m) => [m.width, m.height]), [300, 200])
  })
})
