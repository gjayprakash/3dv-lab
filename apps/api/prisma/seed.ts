import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { ConfigService } from '@nestjs/config'
import { Prisma, PrismaClient } from '@prisma/client'
import { StorageService } from '../src/storage/storage.service'
import { DECOR_DEFAULTS, systemModelKey } from '../src/decor/decor-defaults'

/**
 * Seeds the default decor catalogue. Idempotent: every default is upserted by
 * its slug, so a deploy that runs it again changes nothing a user can see,
 * and a default that gains a field is corrected in place. User uploads are
 * never touched — they have an owner.
 *
 * Model files are uploaded to the bucket under a fixed key per slug, so the
 * second run overwrites the same objects rather than adding more. The URL
 * carries a hash of the bytes, because the objects are served with a year of
 * `immutable` caching: at a fixed key the content changes and the URL does
 * not, so a browser that has seen an older model keeps drawing it for a year.
 * With the hash in the URL, a replaced model is a new URL and the caching is
 * true rather than a promise the seed keeps breaking.
 * Without a bucket the models are pointed at where the web app used to ship
 * them; they will not be found there any more, and the studio then draws the
 * parametric stand-in, which is what a local run without S3 can expect.
 */

/** Seed rows get spaced timestamps so the catalogue lists in shelf order. */
const SEED_EPOCH = Date.UTC(2026, 0, 1)

/** What the ingest recorded about each bundled mesh: who made it, and under what. */
interface Credit {
  readonly license: string
  readonly authors: readonly string[]
  readonly sourceUrl: string
}

/**
 * The attribution manifest, keyed by slug.
 *
 * Nineteen of the bundled meshes are CC-BY-4.0. That licence allows everything
 * this product does with them — commercial use, redistribution from our own
 * bucket, modification — on one condition: the author is named where a user
 * can see it. Copying the credit onto the row is what makes that possible; a
 * JSON file on the server is a record, not an attribution.
 */
function credits(): Record<string, Credit | undefined> {
  const file = path.resolve(process.cwd(), 'prisma/decor-attribution.json')
  return JSON.parse(readFileSync(file, 'utf8')) as Record<string, Credit | undefined>
}

async function main(): Promise<void> {
  const prisma = new PrismaClient()
  const storage = new StorageService(new ConfigService())
  const modelsDir = path.resolve(process.cwd(), 'prisma/models')
  const credited = credits()
  if (!storage.configured) console.warn('seed: object storage is not configured; default models are pointed at /models/<file>, which no longer ships — the stand-ins will draw instead')

  try {
    let uploaded = 0
    for (const [index, item] of DECOR_DEFAULTS.entries()) {
      let model: { url: string; key: string; size: number } | null = null
      if (item.modelFile) {
        if (storage.configured) {
          const key = systemModelKey(item.id)
          const buffer = readFileSync(path.join(modelsDir, item.modelFile))
          const stored = await storage.put(key, buffer, 'model/gltf-binary')
          const revision = createHash('sha256').update(buffer).digest('hex').slice(0, 12)
          model = { url: `${stored.url}?v=${revision}`, key, size: stored.size }
          uploaded += 1
        } else {
          model = { url: `/models/${item.modelFile}`, key: '', size: 0 }
        }
      }
      const shared = {
        name: item.name,
        description: item.description ?? null,
        category: item.category,
        mount: item.mount,
        footprint: [item.footprint[0], item.footprint[1]] as Prisma.InputJsonValue,
        height: item.height,
        shape: item.shape ?? null,
        emitsLight: item.emitsLight === true,
        manualOnly: item.manualOnly === true,
        // Only for the pieces that ship a mesh: a parametric stand-in is ours.
        creditLicense: item.modelFile ? (credited[item.id]?.license ?? null) : null,
        creditAuthors: item.modelFile ? [...(credited[item.id]?.authors ?? [])] : [],
        creditUrl: item.modelFile ? (credited[item.id]?.sourceUrl ?? null) : null,
        keywords: [...item.keywords],
        slots: item.slots as unknown as Prisma.InputJsonValue,
        nodeSlots: item.nodeSlots ? ({ ...item.nodeSlots } as Prisma.InputJsonValue) : Prisma.JsonNull,
        primitive: item.primitive,
        modelUrl: model?.url ?? null,
        modelKey: model && model.key ? model.key : null,
        modelSize: model && model.size ? model.size : null,
        baseScale: 1,
        ownerId: null,
        archivedAt: null,
      }
      await prisma.decorItem.upsert({
        where: { id: item.id },
        create: { id: item.id, ...shared, createdAt: new Date(SEED_EPOCH + index * 1000) },
        update: shared,
      })
    }
    console.log(`seed: ${DECOR_DEFAULTS.length} default decor items upserted, ${uploaded} model(s) uploaded`)
  } finally {
    await prisma.$disconnect()
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
