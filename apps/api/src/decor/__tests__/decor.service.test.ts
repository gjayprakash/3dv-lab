import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { DecorItem } from '@prisma/client'
import { toDefinition } from '../decor.service'

/** A row as Prisma would return it, with sensible defaults a test can override. */
function row(overrides: Partial<DecorItem> = {}): DecorItem {
  return {
    id: 'round-table',
    name: 'Banquet Table',
    description: null,
    category: 'tables',
    mount: 'floor',
    footprint: [1.8, 1.8],
    height: 0.76,
    shape: 'round',
    emitsLight: false,
    manualOnly: false,
    creditLicense: null,
    creditAuthors: [],
    creditUrl: null,
    keywords: ['round table', 'banquet'],
    slots: [
      { id: 'fabricColor', label: 'Cloth', defaultColor: '#f6f1e8' },
      { id: 'accentColor', label: 'Overlay', defaultColor: '#c9a227' },
    ],
    nodeSlots: null,
    primitive: 'round-table',
    modelUrl: null,
    modelKey: null,
    modelSize: null,
    baseScale: 1,
    thumbnailUrl: null,
    thumbnailKey: null,
    ownerId: null,
    source: 'system',
    sourceMoodBoardId: null,
    sourceObjectId: null,
    recolourable: true,
    status: 'ready',
    archivedAt: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  }
}

describe('toDefinition', () => {
  it('maps a default row to the definition the studio reads, leaving out what is absent', () => {
    const definition = toDefinition(row())
    assert.deepEqual(definition, {
      id: 'round-table',
      name: 'Banquet Table',
      category: 'tables',
      mount: 'floor',
      footprint: [1.8, 1.8],
      height: 0.76,
      baseScale: 1,
      shape: 'round',
      keywords: ['round table', 'banquet'],
      slots: [
        { id: 'fabricColor', label: 'Cloth', defaultColor: '#f6f1e8' },
        { id: 'accentColor', label: 'Overlay', defaultColor: '#c9a227' },
      ],
      primitive: 'round-table',
      ownerId: null,
      archivedAt: null,
    })
    assert.equal('modelUrl' in definition, false)
    assert.equal('emitsLight' in definition, false)
    assert.equal('nodeSlots' in definition, false)
  })

  it('carries an upload’s model, owner, scale, node slots and archive date', () => {
    const definition = toDefinition(
      row({
        id: 'a1b2',
        primitive: null,
        modelUrl: 'https://bucket/decor/u/x.glb',
        baseScale: 0.01,
        nodeSlots: { Cushion: 'fabricColor', Legs: 'frameColor', Bogus: 'notASlot' },
        thumbnailUrl: 'https://bucket/decor/u/x.png',
        ownerId: 'user-1',
        emitsLight: true,
        shape: null,
        archivedAt: new Date('2026-02-01T00:00:00Z'),
      }),
    )
    assert.equal(definition.primitive, null)
    assert.equal(definition.modelUrl, 'https://bucket/decor/u/x.glb')
    assert.equal(definition.baseScale, 0.01)
    assert.deepEqual(definition.nodeSlots, { Cushion: 'fabricColor', Legs: 'frameColor' })
    assert.equal(definition.thumbnailUrl, 'https://bucket/decor/u/x.png')
    assert.equal(definition.ownerId, 'user-1')
    assert.equal(definition.emitsLight, true)
    assert.equal('shape' in definition, false)
    assert.equal(definition.archivedAt, '2026-02-01T00:00:00.000Z')
  })

  it('never lets a malformed JSON column reach the renderer', () => {
    const definition = toDefinition(
      row({
        footprint: 'not a pair',
        slots: [{ id: 'fabricColor', label: 'ok', defaultColor: '#fff' }, { id: 'wrong', label: 'x', defaultColor: '#000' }, 'junk'],
        primitive: 'not-a-primitive',
        height: 0,
        baseScale: -3,
      }),
    )
    assert.deepEqual(definition.footprint, [1, 1])
    assert.deepEqual(definition.slots, [{ id: 'fabricColor', label: 'ok', defaultColor: '#fff' }])
    assert.equal(definition.primitive, null)
    assert.equal(definition.height, 1)
    assert.equal(definition.baseScale, 1)
  })
})

// ---------------------------------------------------------------------------
// Uploads: the checks on the file, the cap, and who may change what.

import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type { PrismaService } from '../../prisma/prisma.service'
import type { StorageService } from '../../storage/storage.service'
import { DecorMetaDto, metaFrom } from '../decor.dto'
import { DecorService, isGlb, type UploadedPart } from '../decor.service'

type Row = Record<string, unknown>

/** A `where` of equality clauses, with `OR` as any-of, which is all the service asks of the table. */
type Where = Partial<Record<keyof DecorItem, unknown>> & { OR?: Partial<Record<keyof DecorItem, unknown>>[] }

function matches(found: DecorItem, where: Where): boolean {
  const { OR, ...flat } = where
  for (const [key, value] of Object.entries(flat)) if (found[key as keyof DecorItem] !== value) return false
  return !OR || OR.some((clause) => Object.entries(clause).every(([key, value]) => found[key as keyof DecorItem] === value))
}

/**
 * Enough of Prisma for the service: rows in a map, `where` matched clause by
 * clause, and the raw containment query answered from `references` while the
 * SQL it was asked is kept for asserting.
 */
class FakePrisma {
  readonly rows = new Map<string, DecorItem>()
  /** Decor id -> the projects the raw query should say place it. */
  readonly references = new Map<string, { id: string; name: string }[]>()
  readonly queries: { sql: string; values: unknown[] }[] = []

  readonly decorItem = {
    count: async ({ where }: { where: Where }): Promise<number> => [...this.rows.values()].filter((found) => matches(found, where)).length,
    create: async ({ data }: { data: Row }): Promise<DecorItem> => {
      const created = row({ ...(data as Partial<DecorItem>), createdAt: new Date(), updatedAt: new Date() })
      this.rows.set(created.id, created)
      return created
    },
    findMany: async ({ where }: { where: Where }): Promise<DecorItem[]> => [...this.rows.values()].filter((found) => matches(found, where)),
    findUnique: async ({ where }: { where: { id: string } }): Promise<DecorItem | null> => this.rows.get(where.id) ?? null,
    delete: async ({ where }: { where: { id: string } }): Promise<DecorItem> => {
      const found = this.rows.get(where.id)
      if (!found) throw new Error(`no row ${where.id}`)
      this.rows.delete(where.id)
      return found
    },
    findFirst: async ({ where }: { where: Where }): Promise<DecorItem | null> => [...this.rows.values()].find((found) => matches(found, where)) ?? null,
    update: async ({ where, data }: { where: { id: string }; data: Row }): Promise<DecorItem> => {
      const found = this.rows.get(where.id)
      if (!found) throw new Error(`no row ${where.id}`)
      const updated = { ...found, ...(data as Partial<DecorItem>) }
      this.rows.set(where.id, updated)
      return updated
    },
  }

  /** The tagged template `$queryRaw` is called as; the decor id is inside the JSON document it is handed. */
  async $queryRaw(strings: TemplateStringsArray, ...values: unknown[]): Promise<{ id: string; name: string }[]> {
    this.queries.push({ sql: strings.join('?'), values })
    const document = values.find((value) => typeof value === 'string' && value.startsWith('[{"decorId"')) as string | undefined
    const decorId = document ? (JSON.parse(document) as { decorId: string }[])[0]?.decorId : undefined
    return decorId ? (this.references.get(decorId) ?? []) : []
  }
}

class FakeStorage {
  readonly stored: { kind: string; ownerId: string; contentType: string; extension: string; size: number }[] = []
  readonly removed: (string | null)[] = []
  async remove(key: string | null): Promise<void> {
    this.removed.push(key)
  }
  async store(kind: string, ownerId: string, body: Buffer, contentType: string, extension: string): Promise<{ key: string; url: string; size: number }> {
    this.stored.push({ kind, ownerId, contentType, extension, size: body.length })
    const key = `${kind}/${ownerId}/${this.stored.length}.${extension}`
    return { key, url: `https://bucket.test/${key}`, size: body.length }
  }
}

function service(env: Record<string, string> = {}): { service: DecorService; prisma: FakePrisma; storage: FakeStorage } {
  const prisma = new FakePrisma()
  const storage = new FakeStorage()
  return {
    service: new DecorService(prisma as unknown as PrismaService, storage as unknown as StorageService, new ConfigService(env)),
    prisma,
    storage,
  }
}

/** A glTF binary's header: magic, version 2, and a length — enough to pass the check. */
function glb(extra = 0): Buffer {
  const header = Buffer.alloc(12 + extra)
  header.write('glTF', 0, 'latin1')
  header.writeUInt32LE(2, 4)
  header.writeUInt32LE(header.length, 8)
  return header
}

function part(buffer: Buffer, mimetype = 'model/gltf-binary', fieldname = 'model'): UploadedPart {
  return { fieldname, originalname: `${fieldname}.bin`, mimetype, size: buffer.length, buffer }
}

function meta(overrides: Partial<DecorMetaDto> = {}): DecorMetaDto {
  return Object.assign(new DecorMetaDto(), { name: 'Velvet sofa', category: 'seating', mount: 'floor', footprint: [1.8, 0.9], height: 0.8 }, overrides)
}

const ALICE = '11111111-1111-4111-8111-111111111111'
const BOB = '22222222-2222-4222-8222-222222222222'

describe('isGlb', () => {
  it('accepts a glTF binary header and refuses anything else', () => {
    assert.equal(isGlb(glb()), true)
    assert.equal(isGlb(glb(4096)), true)
    assert.equal(isGlb(Buffer.from('%PDF-1.7 ...')), false)
    assert.equal(isGlb(Buffer.from('{"asset":{"version":"2.0"}}')), false)
    // The magic alone, without the rest of the 12-byte header, is not a file.
    assert.equal(isGlb(Buffer.from('glTF')), false)
    assert.equal(isGlb(Buffer.alloc(0)), false)
  })
})

describe('metaFrom', () => {
  it('parses and validates the JSON string', async () => {
    const parsed = await metaFrom(JSON.stringify({ name: 'Arch', category: 'florals', mount: 'floor', footprint: [2, 0.5], height: 2.4, baseScale: 0.01 }))
    assert.equal(parsed.name, 'Arch')
    assert.deepEqual(parsed.footprint, [2, 0.5])
    assert.equal(parsed.baseScale, 0.01)
  })

  it('refuses a missing field, broken JSON, and keys the client may not set', async () => {
    await assert.rejects(metaFrom(undefined), BadRequestException)
    await assert.rejects(metaFrom('{not json'), BadRequestException)
    await assert.rejects(metaFrom('[]'), BadRequestException)
    // A smuggled model URL or owner is refused outright, not silently dropped.
    await assert.rejects(
      metaFrom(JSON.stringify({ name: 'Arch', category: 'florals', mount: 'floor', footprint: [2, 0.5], height: 2.4, modelUrl: 'https://evil.test/x.glb' })),
      BadRequestException,
    )
    await assert.rejects(metaFrom(JSON.stringify({ name: 'Arch', category: 'florals', mount: 'floor', footprint: [2, 0.5], height: 2.4, ownerId: null })), BadRequestException)
  })

  it('bounds sizes and enumerations', async () => {
    const base = { name: 'Arch', category: 'florals', mount: 'floor', footprint: [2, 0.5], height: 2.4 }
    await assert.rejects(metaFrom(JSON.stringify({ ...base, category: 'vehicles' })), BadRequestException)
    await assert.rejects(metaFrom(JSON.stringify({ ...base, mount: 'sky' })), BadRequestException)
    await assert.rejects(metaFrom(JSON.stringify({ ...base, footprint: [2] })), BadRequestException)
    await assert.rejects(metaFrom(JSON.stringify({ ...base, height: 0 })), BadRequestException)
    await assert.rejects(metaFrom(JSON.stringify({ ...base, height: 500 })), BadRequestException)
    await assert.rejects(metaFrom(JSON.stringify({ ...base, slots: [{ id: 'fabricColor', label: 'Cloth', defaultColor: 'red' }] })), BadRequestException)
  })
})

describe('DecorService.create', () => {
  it('stores the model and thumbnail, then the row under the user, with the standard slots when none were given', async () => {
    const { service: decor, prisma, storage } = service()
    const created = await decor.create(ALICE, meta(), part(glb(64)), part(Buffer.from('png'), 'image/png', 'thumbnail'))

    assert.equal(created.ownerId, ALICE)
    assert.equal(created.name, 'Velvet sofa')
    assert.equal(created.primitive, null)
    assert.equal(created.modelUrl, 'https://bucket.test/decor/' + ALICE + '/1.glb')
    assert.equal(created.thumbnailUrl, 'https://bucket.test/decor/' + ALICE + '/2.png')
    assert.equal(created.baseScale, 1)
    assert.deepEqual(created.slots.map((slot) => slot.id), ['fabricColor', 'frameColor', 'accentColor'])
    assert.deepEqual(created.keywords, ['velvet', 'sofa'])
    assert.deepEqual(storage.stored.map((entry) => [entry.kind, entry.contentType, entry.extension]), [
      ['decor', 'model/gltf-binary', 'glb'],
      ['decor', 'image/png', 'png'],
    ])
    assert.equal(prisma.rows.size, 1)
    // The id is minted here, never taken from the client.
    assert.match(created.id, /^[0-9a-f-]{36}$/)
  })

  it('refuses a file that is not a glTF binary before anything is stored', async () => {
    const { service: decor, prisma, storage } = service()
    await assert.rejects(decor.create(ALICE, meta(), part(Buffer.from('%PDF-1.7 not a model at all')), undefined), BadRequestException)
    await assert.rejects(decor.create(ALICE, meta(), part(glb(), 'application/octet-stream'), undefined), BadRequestException)
    await assert.rejects(decor.create(ALICE, meta(), part(glb()), part(Buffer.from('gif'), 'image/gif', 'thumbnail')), BadRequestException)
    assert.equal(storage.stored.length, 0)
    assert.equal(prisma.rows.size, 0)
  })

  it('caps active items per user, counting archived ones as freed', async () => {
    const { service: decor } = service({ DECOR_MAX_PER_USER: '2' })
    await decor.create(ALICE, meta(), part(glb()), undefined)
    const second = await decor.create(ALICE, meta({ name: 'Second' }), part(glb()), undefined)
    await assert.rejects(decor.create(ALICE, meta({ name: 'Third' }), part(glb()), undefined), BadRequestException)
    // Another user's count is their own.
    await decor.create(BOB, meta(), part(glb()), undefined)
    await decor.archive(ALICE, second.id)
    const third = await decor.create(ALICE, meta({ name: 'Third' }), part(glb()), undefined)
    assert.equal(third.name, 'Third')
  })

  it('falls back to fifty when the cap is unset or nonsense', async () => {
    for (const env of [{}, { DECOR_MAX_PER_USER: 'lots' }, { DECOR_MAX_PER_USER: '0' }] as Record<string, string>[]) {
      const { service: decor } = service(env)
      for (let index = 0; index < 50; index += 1) await decor.create(ALICE, meta(), part(glb()), undefined)
      await assert.rejects(decor.create(ALICE, meta(), part(glb()), undefined), BadRequestException)
    }
  })
})

describe('DecorService ownership', () => {
  it('lets an owner edit and archive their own item, and lists neither once archived', async () => {
    const { service: decor } = service()
    const created = await decor.create(ALICE, meta(), part(glb()), undefined)

    const updated = await decor.update(ALICE, created.id, { name: 'Renamed', footprint: [2, 1], baseScale: 0.5, shape: 'round', nodeSlots: { Seat: 'fabricColor', Junk: 'nope' } })
    assert.equal(updated.name, 'Renamed')
    assert.deepEqual(updated.footprint, [2, 1])
    assert.equal(updated.baseScale, 0.5)
    assert.equal(updated.shape, 'round')
    assert.deepEqual(updated.nodeSlots, { Seat: 'fabricColor' })

    await decor.archive(ALICE, created.id)
    assert.deepEqual((await decor.list(ALICE)).map((item) => item.id), [])
    // Archiving twice is harmless, and the item still answers by id for the scenes that placed it.
    await decor.archive(ALICE, created.id)
    assert.notEqual((await decor.findOne(ALICE, created.id)).archivedAt, null)
  })

  it("answers 403 for a default and 404 for another user's item, on both routes", async () => {
    const { service: decor, prisma } = service()
    prisma.rows.set('round-table', row({ id: 'round-table', ownerId: null }))
    const bobs = await decor.create(BOB, meta(), part(glb()), undefined)

    await assert.rejects(decor.update(ALICE, 'round-table', { name: 'Mine now' }), ForbiddenException)
    await assert.rejects(decor.archive(ALICE, 'round-table'), ForbiddenException)
    await assert.rejects(decor.update(ALICE, bobs.id, { name: 'Mine now' }), NotFoundException)
    await assert.rejects(decor.archive(ALICE, bobs.id), NotFoundException)
    await assert.rejects(decor.update(ALICE, 'never-existed', { name: 'x' }), NotFoundException)
    // Nothing changed hands.
    assert.equal(prisma.rows.get('round-table')?.archivedAt, null)
    assert.equal(prisma.rows.get(bobs.id)?.name, 'Velvet sofa')
  })
})

describe('DecorService references', () => {
  it('asks Postgres for the owner\'s projects whose scene contains the placement, by JSONB containment', async () => {
    const { service: decor, prisma } = service()
    const created = await decor.create(ALICE, meta(), part(glb()), undefined)
    prisma.references.set(created.id, [{ id: 'p1', name: 'Garden reception' }, { id: 'p2', name: 'Hall B' }])

    assert.equal(await decor.countReferences(ALICE, created.id), 2)
    const query = prisma.queries.at(-1)
    assert.ok(query)
    assert.match(query.sql, /FROM "projects"/)
    assert.match(query.sql, /"ownerId" = \?::uuid/)
    assert.match(query.sql, /"scene"->'decor' @> \?::jsonb/)
    // Both the owner and the document are parameters, never spliced into the text.
    assert.deepEqual(query.values, [ALICE, JSON.stringify([{ decorId: created.id }])])
  })

  it('reports usage by project name, for defaults too, and hides another user\'s item', async () => {
    const { service: decor, prisma } = service()
    prisma.rows.set('round-table', row({ id: 'round-table', ownerId: null }))
    prisma.references.set('round-table', [{ id: 'p1', name: 'Garden reception' }])
    assert.deepEqual(await decor.usage(ALICE, 'round-table'), { projectCount: 1, projects: [{ id: 'p1', name: 'Garden reception' }] })

    const bobs = await decor.create(BOB, meta(), part(glb()), undefined)
    assert.deepEqual(await decor.usage(BOB, bobs.id), { projectCount: 0, projects: [] })
    await assert.rejects(decor.usage(ALICE, bobs.id), NotFoundException)
  })
})

describe('DecorService deleted items', () => {
  it('lists archived items only when asked, and only the caller\'s own', async () => {
    const { service: decor, prisma } = service()
    prisma.rows.set('round-table', row({ id: 'round-table', ownerId: null }))
    const kept = await decor.create(ALICE, meta({ name: 'Kept' }), part(glb()), undefined)
    const gone = await decor.create(ALICE, meta({ name: 'Gone' }), part(glb()), undefined)
    const bobs = await decor.create(BOB, meta({ name: 'Bobs' }), part(glb()), undefined)
    await decor.archive(ALICE, gone.id)
    await decor.archive(BOB, bobs.id)

    assert.deepEqual((await decor.list(ALICE)).map((item) => item.id), ['round-table', kept.id])
    assert.deepEqual((await decor.list(ALICE, true)).map((item) => item.id), ['round-table', kept.id, gone.id])
  })

  it('refuses edits to an archived item until it is restored', async () => {
    const { service: decor } = service()
    const created = await decor.create(ALICE, meta(), part(glb()), undefined)
    await decor.archive(ALICE, created.id)
    await assert.rejects(decor.update(ALICE, created.id, { name: 'Renamed' }), ConflictException)

    const restored = await decor.restore(ALICE, created.id)
    assert.equal(restored.archivedAt, null)
    assert.equal((await decor.update(ALICE, created.id, { name: 'Renamed' })).name, 'Renamed')
    // Restoring an active item is a no-op, not an error.
    assert.equal((await decor.restore(ALICE, created.id)).name, 'Renamed')
  })

  it('restores under the same cap as an upload', async () => {
    const { service: decor } = service({ DECOR_MAX_PER_USER: '1' })
    const first = await decor.create(ALICE, meta({ name: 'First' }), part(glb()), undefined)
    await decor.archive(ALICE, first.id)
    await decor.create(ALICE, meta({ name: 'Second' }), part(glb()), undefined)
    await assert.rejects(decor.restore(ALICE, first.id), BadRequestException)
    assert.notEqual((await decor.findOne(ALICE, first.id)).archivedAt, null)
  })

  it('removes an archived, unreferenced item and its files for good', async () => {
    const { service: decor, prisma, storage } = service()
    const created = await decor.create(ALICE, meta(), part(glb()), part(Buffer.from('png'), 'image/png', 'thumbnail'))
    // Live items cannot be destroyed outright: archiving is the only door.
    await assert.rejects(decor.destroy(ALICE, created.id), ConflictException)
    await decor.archive(ALICE, created.id)

    // Still placed somewhere: it stays, so that scene keeps rendering.
    prisma.references.set(created.id, [{ id: 'p1', name: 'Garden reception' }])
    await assert.rejects(decor.destroy(ALICE, created.id), ConflictException)
    assert.equal(prisma.rows.has(created.id), true)
    assert.deepEqual(storage.removed, [])

    prisma.references.delete(created.id)
    assert.deepEqual(await decor.destroy(ALICE, created.id), { id: created.id })
    assert.equal(prisma.rows.has(created.id), false)
    assert.deepEqual(storage.removed, ['decor/' + ALICE + '/1.glb', 'decor/' + ALICE + '/2.png'])
    await assert.rejects(decor.findOne(ALICE, created.id), NotFoundException)
  })

  it('never restores or destroys a default, and hides another user\'s item on both', async () => {
    const { service: decor, prisma, storage } = service()
    prisma.rows.set('round-table', row({ id: 'round-table', ownerId: null }))
    const bobs = await decor.create(BOB, meta(), part(glb()), undefined)
    await decor.archive(BOB, bobs.id)

    await assert.rejects(decor.restore(ALICE, 'round-table'), ForbiddenException)
    await assert.rejects(decor.destroy(ALICE, 'round-table'), ForbiddenException)
    await assert.rejects(decor.restore(ALICE, bobs.id), NotFoundException)
    await assert.rejects(decor.destroy(ALICE, bobs.id), NotFoundException)
    assert.equal(prisma.rows.size, 2)
    assert.deepEqual(storage.removed, [])
  })
})
