import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, it } from 'node:test'
import { DECOR_CATEGORIES, DECOR_PRIMITIVE_KINDS, DECOR_SLOT_IDS, MOUNT_SURFACES } from '@venue/shared'
import { DECOR_DEFAULTS, systemModelKey, toDefinition } from '../decor-defaults'

/**
 * Every slug the catalogue shipped with before it started growing.
 *
 * Scenes saved against these name their pieces by id, so one renamed or
 * dropped is a piece that silently stops drawing in somebody's saved venue.
 * The list is frozen on purpose: adding to the catalogue must never edit it.
 */
const ORIGINAL_SLUGS = [
  'lounge-sofa', 'folding-chair', 'armchair', 'dining-table', 'coffee-table', 'round-table',
  'cocktail-table', 'floral-arch', 'flower-wall', 'centerpiece', 'pedestal-arrangement', 'mandap',
  'marigold-garland', 'drape-panel', 'ceiling-drape', 'chandelier', 'string-lights', 'uplight',
  'floor-lamp', 'candelabra', 'carpet', 'aisle-runner', 'dance-floor', 'stage-riser',
]

describe('the seeded defaults', () => {
  it('still carry every slug a saved scene may already name', () => {
    const ids = new Set(DECOR_DEFAULTS.map((item) => item.id))
    assert.equal(ORIGINAL_SLUGS.length, 24)
    for (const slug of ORIGINAL_SLUGS) assert.ok(ids.has(slug), `${slug} has been renamed or dropped`)
  })

  it('keep the slugs stored scenes name, each once', () => {
    const ids = DECOR_DEFAULTS.map((item) => item.id)
    assert.equal(new Set(ids).size, ids.length)
    for (const id of ids) assert.match(id, /^[a-z][a-z0-9-]*$/)
    for (const known of ['folding-chair', 'round-table', 'drape-panel', 'mandap', 'dance-floor', 'aisle-runner']) assert.ok(ids.includes(known), known)
  })

  it('are complete enough to place, size and colour', () => {
    for (const item of DECOR_DEFAULTS) {
      assert.ok(item.height > 0, `${item.id} height`)
      assert.ok(item.footprint[0] > 0 && item.footprint[1] > 0, `${item.id} footprint`)
      assert.ok(item.slots.length >= 2, `${item.id} slots`)
      for (const slot of item.slots) assert.ok(DECOR_SLOT_IDS.includes(slot.id), `${item.id} slot ${slot.id}`)
      assert.ok(item.primitive !== null && DECOR_PRIMITIVE_KINDS.includes(item.primitive), `${item.id} primitive`)
      for (const slot of Object.values(item.nodeSlots ?? {})) assert.ok(DECOR_SLOT_IDS.includes(slot), `${item.id} node slot ${slot}`)
      assert.ok(item.keywords.length > 0, `${item.id} keywords`)
      assert.ok(DECOR_CATEGORIES.some((entry) => entry.id === item.category), `${item.id} category ${item.category}`)
      assert.ok(MOUNT_SURFACES.includes(item.mount), `${item.id} mount ${item.mount}`)
    }
  })

  it('ship the model file, and its licence, for every item that names one', () => {
    const withModels = DECOR_DEFAULTS.filter((item) => item.modelFile)
    assert.ok(withModels.length > 30, `only ${withModels.length} items have a mesh`)
    // From the package root, as the seed reads them, not from wherever the tests were compiled to.
    const root = process.cwd()
    const attribution = JSON.parse(readFileSync(path.resolve(root, 'prisma/decor-attribution.json'), 'utf8')) as Record<
      string,
      { license: string; sourceUrl: string; authors: string[] }
    >
    for (const item of withModels) {
      assert.ok(existsSync(path.resolve(root, 'prisma/models', item.modelFile as string)), `${item.id}: ${item.modelFile}`)
      // Every byte here is re-served to our users, so nothing ships without a
      // recorded licence saying we may.
      const credit = attribution[item.id]
      assert.ok(credit, `${item.id} has a mesh but no attribution entry`)
      // CC0 asks nothing; CC-BY asks that the author be named, which the entry
      // does. Anything non-commercial or share-alike may not be handed on at
      // all, and must never reach this file.
      assert.ok(['CC0-1.0', 'CC-BY-4.0'].includes(credit.license), `${item.id} licence ${credit.license}`)
      if (credit.license === 'CC-BY-4.0') assert.ok(credit.authors[0], `${item.id} must name its author`)
      assert.ok(credit.sourceUrl.startsWith('https://'), `${item.id} source url`)
      assert.ok(credit.authors.length > 0, `${item.id} authors`)
    }
    // And nothing is credited that is not actually shipped.
    const named = new Set(withModels.map((item) => item.id))
    for (const slug of Object.keys(attribution)) assert.ok(named.has(slug), `${slug} is credited but no item names it`)
  })

  it('map to a definition with a fixed model key per slug', () => {
    const chair = DECOR_DEFAULTS.find((item) => item.id === 'folding-chair')
    assert.ok(chair)
    assert.equal(systemModelKey(chair.id), 'decor/system/folding-chair.glb')
    const stored = toDefinition(chair, 'https://bucket/decor/system/folding-chair.glb')
    assert.equal(stored.modelUrl, 'https://bucket/decor/system/folding-chair.glb')
    assert.equal(stored.baseScale, 1)
    assert.equal(stored.ownerId, null)
    assert.equal(stored.archivedAt, null)
    assert.equal('modelFile' in stored, false)
    const local = toDefinition(chair, undefined)
    assert.equal('modelUrl' in local, false)
  })
})
