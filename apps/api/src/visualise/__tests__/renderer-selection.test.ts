import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { ConfigService } from '@nestjs/config'
import { harness } from '../../mesh/__tests__/fakes'
import { chooseRenderer } from '../image-renderer.provider'
import { MeshImageRenderer } from '../mesh-image-renderer'
import { ReplicateImageRenderer } from '../replicate-image-renderer'

function renderers(env: Record<string, string>): { mesh: MeshImageRenderer; replicate: ReplicateImageRenderer; config: ConfigService } {
  const config = new ConfigService(env)
  const { mesh } = harness()
  return { mesh: new MeshImageRenderer(config, mesh), replicate: new ReplicateImageRenderer(config), config }
}

describe('chooseRenderer', () => {
  it('defaults to the gateway', () => {
    const { mesh, replicate, config } = renderers({ MESH_API_KEY: 'k' })
    assert.equal(chooseRenderer(config, mesh, replicate).name, 'mesh')
  })

  it('honours VISUALISE_RENDERER=replicate and does not fall back when it is unconfigured', () => {
    const { mesh, replicate, config } = renderers({ MESH_API_KEY: 'k', VISUALISE_RENDERER: 'replicate' })
    const chosen = chooseRenderer(config, mesh, replicate)
    // A silent fallback would render a different picture than the one priced.
    assert.equal(chosen.name, 'replicate')
    assert.equal(chosen.configured, false)
    assert.match(chosen.reason ?? '', /REPLICATE_API_TOKEN/)
  })

  it('treats an unknown value as mesh', () => {
    const { mesh, replicate, config } = renderers({ MESH_API_KEY: 'k', VISUALISE_RENDERER: 'dalle' })
    assert.equal(chooseRenderer(config, mesh, replicate).name, 'mesh')
  })
})

describe('configured-ness', () => {
  it('the gateway renderer needs only the key, and says so when it is missing', () => {
    assert.equal(renderers({ MESH_API_KEY: 'k' }).mesh.configured, true)
    // An empty value, not an absent key: ConfigService falls through to
    // process.env for an absent one, and this shell may have the real key.
    const bare = renderers({ MESH_API_KEY: '' }).mesh
    assert.equal(bare.configured, false)
    assert.match(bare.reason ?? '', /MESH_API_KEY/)
  })

  it('the gateway renderer takes its model from the environment, with a structure-preserving default', () => {
    assert.equal(renderers({ MESH_API_KEY: 'k' }).mesh.model, 'google/gemini-3.1-flash-image')
    assert.equal(renderers({ MESH_API_KEY: 'k', MESH_VISUALISE_RENDER_MODEL: 'alibaba/qwen-image-edit-2511' }).mesh.model, 'alibaba/qwen-image-edit-2511')
  })

  it('replicate needs both a token and a model version, and names whichever is missing', () => {
    assert.match(renderers({ REPLICATE_API_TOKEN: '', REPLICATE_VISUALISE_MODEL: 'v1' }).replicate.reason ?? '', /TOKEN/)
    assert.match(renderers({ REPLICATE_API_TOKEN: 't', REPLICATE_VISUALISE_MODEL: '' }).replicate.reason ?? '', /MODEL/)
    assert.equal(renderers({ REPLICATE_API_TOKEN: 't', REPLICATE_VISUALISE_MODEL: 'v1' }).replicate.configured, true)
  })

  it('replicate prices from its env table and says nothing when unset', () => {
    assert.equal(renderers({ REPLICATE_VISUALISE_USD_PER_IMAGE: '' }).replicate.pricePerImage(), null)
    assert.equal(renderers({ REPLICATE_VISUALISE_USD_PER_IMAGE: '0.04' }).replicate.pricePerImage()?.toString(), '0.04')
  })
})
