import { ConfigService } from '@nestjs/config'
import { Prisma, PrismaClient } from '@prisma/client'
import { decodeImageDataUrl } from './data-url'
import { StorageService, type StorageKind } from './storage.service'

/**
 * One-off: moves files a database still holds in its rows into the bucket.
 *
 *   DATABASE_URL=… AWS_REGION=… AWS_ACCESS_KEY_ID=… AWS_SECRET_ACCESS_KEY=… S3_BUCKET=… \
 *     npm run storage:move -w @venue/api
 *
 * Run it against a database *before* deploying the release that drops the
 * byte and data-URL columns: that release's last migration refuses to run
 * while any row is unmoved, and by then the app has no code that could move
 * one. This script is written against the old columns by name, in SQL, so it
 * needs neither the old Prisma client nor the new one to match the database
 * it is pointed at. It first adds the URL/key columns if they are missing,
 * exactly as the expand migrations would (which is why those are idempotent),
 * then moves PDFs, thumbnails and previews a batch at a time until none are
 * left, and reports the count. Safe to re-run; it does nothing on a database
 * that has already moved.
 */

const BATCH = 10

interface Row {
  readonly id: string
  readonly ownerId: string
  /** `bytea` arrives as a Uint8Array, text as a string. */
  readonly value: Uint8Array | string | null
}

interface Decoded {
  readonly buffer: Buffer
  readonly contentType: string
  readonly extension: string
}

async function columnExists(prisma: PrismaClient, table: string, column: string): Promise<boolean> {
  const rows = await prisma.$queryRaw<{ n: number }[]>`
    SELECT COUNT(*)::int AS n FROM information_schema.columns WHERE table_name = ${table} AND column_name = ${column}`
  return (rows[0]?.n ?? 0) > 0
}

/** The expand migrations' columns, added the same idempotent way. */
async function ensureColumns(prisma: PrismaClient): Promise<void> {
  await prisma.$executeRawUnsafe(`ALTER TABLE "floor_plans"
    ADD COLUMN IF NOT EXISTS "fileKey" TEXT, ADD COLUMN IF NOT EXISTS "fileUrl" TEXT,
    ADD COLUMN IF NOT EXISTS "thumbnailKey" TEXT, ADD COLUMN IF NOT EXISTS "thumbnailUrl" TEXT`)
  await prisma.$executeRawUnsafe(`ALTER TABLE "mood_boards"
    ADD COLUMN IF NOT EXISTS "fileKey" TEXT, ADD COLUMN IF NOT EXISTS "fileUrl" TEXT,
    ADD COLUMN IF NOT EXISTS "previewKey" TEXT, ADD COLUMN IF NOT EXISTS "previewUrl" TEXT,
    ADD COLUMN IF NOT EXISTS "thumbnailKey" TEXT, ADD COLUMN IF NOT EXISTS "thumbnailUrl" TEXT`)
}

/**
 * Moves one column of one table: rows where `source` is set and `urlColumn`
 * is not. `decode` turns the stored value into bytes and a type; PDFs are
 * bytes already, images are data URLs.
 */
async function moveColumn(
  prisma: PrismaClient,
  storage: StorageService,
  table: string,
  kind: StorageKind,
  source: string,
  urlColumn: string,
  keyColumn: string,
  decode: (value: Uint8Array | string) => Decoded | null,
): Promise<number> {
  if (!(await columnExists(prisma, table, source))) return 0
  // The old image columns were NOT NULL; the expand migration relaxes them, and so must this before clearing one.
  await prisma.$executeRawUnsafe(`ALTER TABLE "${table}" ALTER COLUMN "${source}" DROP NOT NULL`)
  let moved = 0
  for (;;) {
    const rows = await prisma.$queryRaw<Row[]>(
      Prisma.sql`SELECT "id", "ownerId", ${Prisma.raw(`"${source}"`)} AS "value" FROM ${Prisma.raw(`"${table}"`)}
        WHERE ${Prisma.raw(`"${source}"`)} IS NOT NULL AND ${Prisma.raw(`"${urlColumn}"`)} IS NULL LIMIT ${BATCH}`,
    )
    if (rows.length === 0) return moved
    for (const row of rows) {
      if (row.value === null) continue
      const decoded = decode(row.value)
      if (!decoded) {
        console.warn(`${table}.${source} ${row.id}: not a file we can store; left as is`)
        continue
      }
      const stored = await storage.store(kind, row.ownerId, decoded.buffer, decoded.contentType, decoded.extension)
      await prisma.$executeRaw(
        Prisma.sql`UPDATE ${Prisma.raw(`"${table}"`)} SET ${Prisma.raw(`"${urlColumn}"`)} = ${stored.url}, ${Prisma.raw(`"${keyColumn}"`)} = ${stored.key}, ${Prisma.raw(`"${source}"`)} = NULL WHERE "id" = ${row.id}::uuid`,
      )
      moved += 1
    }
    // A row that could not be decoded stays selected forever; stop rather than spin.
    if (rows.every((row) => row.value === null || decode(row.value) === null)) return moved
  }
}

const pdf = (value: Uint8Array | string): Decoded | null =>
  typeof value === 'string' ? null : { buffer: Buffer.from(value), contentType: 'application/pdf', extension: 'pdf' }
const image = (value: Uint8Array | string): Decoded | null => (typeof value === 'string' ? decodeImageDataUrl(value) : null)

async function main(): Promise<void> {
  const storage = new StorageService(new ConfigService())
  if (!storage.configured) {
    throw new Error('S3_BUCKET, AWS_REGION, AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY must be set.')
  }
  const prisma = new PrismaClient()
  try {
    await ensureColumns(prisma)
    const counts = {
      planPdfs: await moveColumn(prisma, storage, 'floor_plans', 'floorplans', 'file', 'fileUrl', 'fileKey', pdf),
      planThumbnails: await moveColumn(prisma, storage, 'floor_plans', 'floorplans', 'thumbnail', 'thumbnailUrl', 'thumbnailKey', image),
      boardPdfs: await moveColumn(prisma, storage, 'mood_boards', 'moodboards', 'file', 'fileUrl', 'fileKey', pdf),
      boardPreviews: await moveColumn(prisma, storage, 'mood_boards', 'moodboards', 'preview', 'previewUrl', 'previewKey', image),
      boardThumbnails: await moveColumn(prisma, storage, 'mood_boards', 'moodboards', 'thumbnail', 'thumbnailUrl', 'thumbnailKey', image),
    }
    console.log('moved into object storage:', JSON.stringify(counts))
    const remaining = await prisma.$queryRaw<{ n: number }[]>`
      SELECT (
        (SELECT COUNT(*) FROM "floor_plans" WHERE "thumbnailUrl" IS NULL) +
        (SELECT COUNT(*) FROM "mood_boards" WHERE "thumbnailUrl" IS NULL OR "previewUrl" IS NULL)
      )::int AS n`
    const left = remaining[0]?.n ?? 0
    console.log(left === 0 ? 'every row is in the bucket; the release can be deployed' : `${left} row(s) still lack a stored image and would block the deploy`)
    process.exitCode = left === 0 ? 0 : 1
  } finally {
    await prisma.$disconnect()
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
