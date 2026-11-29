import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { ConfigService } from '@nestjs/config'
import sharp from 'sharp'
import { SCAN_IN_PROGRESS } from '@venue/shared'
import type { PrismaService } from '../../../prisma/prisma.service'
import type { StorageService } from '../../../storage/storage.service'
import { completion, harness } from '../../../mesh/__tests__/fakes'
import { MoodBoardScanService } from '../moodboard-scan.service'
import type { PageRenderer, RenderedPage } from '../page-renderer'
import { ScanDetector } from '../scan-detector'

const SCAN = { id: 'scan-1', moodBoardId: 'board-1', ownerId: 'user-1' }

/**
 * What a page of a mood board is, as far as the worker is concerned.
 *
 * The render and the artwork are deliberately different shapes, so a test can
 * tell which one a stored picture came from.
 */
async function page(number: number, withArtwork = false): Promise<RenderedPage> {
  const png = await sharp({ create: { width: 400, height: 300, channels: 3, background: '#cccccc' } }).png().toBuffer()
  const artwork = withArtwork
    ? await sharp({ create: { width: 100, height: 100, channels: 3, background: '#884422' } }).png().toBuffer()
    : null
  return { page: number, png, width: 400, height: 300, artwork }
}

/** One page's answer, as the model would return it. */
function answer(overrides: Record<string, unknown> | null = {}): string {
  if (overrides === null) return JSON.stringify({ hasObject: false, label: '', category: 'other', mount: 'floor', kind: 'scene', confidence: 0, estimatedSize: [0, 0, 0], colors: [], note: '' })
  return JSON.stringify(found(overrides))
}

function found(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    hasObject: true,
    label: 'Lounge chair',
    category: 'seating',
    mount: 'floor',
    kind: 'item',
    confidence: 0.9,
    estimatedSize: [0.8, 0.8, 0.8],
    colors: ['#aabbcc'],
    note: '',
    ...overrides,
  }
}

/** Enough of Prisma for one pass, recording every write so a test can read the story back. */
class FakePrisma {
  claimable = true
  board: { fileUrl: string | null; pageCount: number; name: string } | null = { fileUrl: 'https://bucket.test/moodboards/user-1/a.pdf', pageCount: 3, name: 'Barn' }
  readonly scanUpdates: Record<string, unknown>[] = []
  readonly sweeps: { where: Record<string, unknown>; data: Record<string, unknown> }[] = []
  readonly objects: Record<string, unknown>[] = []

  readonly moodBoard = {
    findUnique: async (): Promise<unknown> => this.board,
  }

  readonly moodBoardScan = {
    update: async ({ data }: { data: Record<string, unknown> }): Promise<unknown> => {
      this.scanUpdates.push(data)
      return data
    },
    /** The sweep for passes a dead process left behind. */
    updateMany: async (args: { where: Record<string, unknown>; data: Record<string, unknown> }): Promise<{ count: number }> => {
      this.sweeps.push(args)
      return { count: 0 }
    },
  }

  readonly moodBoardObject = {
    create: async ({ data }: { data: Record<string, unknown> }): Promise<unknown> => {
      this.objects.push(data)
      return data
    },
  }

  /** Set when a test needs the cost query to fail the way a bad cast does. */
  costFails = false

  /** The claim and the cost query are the only raw SQL the worker runs. */
  async $queryRaw(strings: TemplateStringsArray): Promise<unknown[]> {
    const sql = strings.join('?')
    if (sql.includes('UPDATE "mood_board_scans"')) {
      if (!this.claimable) return []
      this.claimable = false
      return [SCAN]
    }
    if (this.costFails) throw new Error('operator does not exist: uuid = text')
    return [{ total: '0.004' }]
  }

  /** The last thing written, which is how a pass ends. */
  get finished(): Record<string, unknown> | undefined {
    return this.scanUpdates.at(-1)
  }

  asService(): PrismaService {
    return this as unknown as PrismaService
  }
}

class FakeStorage {
  readonly stored: string[] = []
  /** Which call to refuse, 1-based, so a test can lose one page and keep the rest. */
  failOn: number | null = null
  owns(): boolean {
    return true
  }
  async store(kind: string): Promise<{ key: string; url: string; size: number }> {
    if (this.failOn !== null && this.stored.length + 1 === this.failOn) throw new Error('the bucket refused it')
    this.stored.push(kind)
    const key = `${kind}/user-1/${this.stored.length}.png`
    return { key, url: `https://bucket.test/${key}`, size: 10 }
  }
  async remove(): Promise<void> {}
  asService(): StorageService {
    return this as unknown as StorageService
  }
}

/** Pages without a PDF: rendering is pdf.js's job and is not what this is testing. */
function renderer(pages: number, withArtwork = false): PageRenderer {
  return {
    render: async (_pdf: Buffer, limit: number, onPage: (p: RenderedPage) => Promise<void>): Promise<number> => {
      for (let number = 1; number <= Math.min(pages, limit); number += 1) await onPage(await page(number, withArtwork))
      return pages
    },
  } as unknown as PageRenderer
}

interface Built {
  readonly worker: MoodBoardScanService
  readonly prisma: FakePrisma
  readonly storage: FakeStorage
  readonly openai: ReturnType<typeof harness>['openai']
}

function build(options: { pages?: number; answers?: string[]; maxPages?: number; artwork?: boolean } = {}): Built {
  const mesh = harness()
  for (const reply of options.answers ?? [answer()]) mesh.openai.queue.push(completion(reply))
  const prisma = new FakePrisma()
  const storage = new FakeStorage()
  const detector = new ScanDetector(mesh.mesh, new ConfigService({}))
  const worker = new MoodBoardScanService(
    prisma.asService(),
    storage.asService(),
    renderer(options.pages ?? 1, options.artwork ?? false),
    detector,
    new ConfigService(options.maxPages ? { SCAN_MAX_PAGES: String(options.maxPages) } : {}),
  )
  // Every page fetch is the PDF from our own bucket; there is no bucket here.
  ;(worker as unknown as { fetchPdf: () => Promise<Buffer> }).fetchPdf = async () => Buffer.from('%PDF-1.7')
  return { worker, prisma, storage, openai: mesh.openai }
}

describe('MoodBoardScanService', () => {
  it('claims a pass, keeps one piece per page, and finishes ready', async () => {
    const { worker, prisma, storage } = build({ pages: 2, answers: [answer(), answer({ label: 'Arch' })] })
    await worker.tick()

    assert.equal(prisma.objects.length, 2)
    const [first] = prisma.objects
    assert.equal(first?.['label'], 'Lounge chair')
    assert.equal(first?.['page'], 1)
    assert.equal(first?.['scanId'], 'scan-1')
    assert.equal(first?.['moodBoardId'], 'board-1')
    assert.equal(first?.['kind'], 'item')
    // One picture per piece: there is no separate cutout to keep beside it.
    assert.deepEqual(storage.stored, ['scans', 'scans'])

    const finished = prisma.finished
    assert.equal(finished?.['status'], 'ready')
    assert.equal(finished?.['objectCount'], 2)
    assert.equal(finished?.['error'], null)
    assert.ok(finished?.['completedAt'] instanceof Date)
    assert.equal(String(finished?.['costUsd']), '0.004')
  })

  it('reports progress a page at a time rather than all at the end', async () => {
    const { worker, prisma } = build({ pages: 3, answers: [answer(null), answer(null), answer(null)] })
    await worker.tick()
    const counts = prisma.scanUpdates.map((update) => update['pagesScanned']).filter((value) => value !== undefined)
    assert.deepEqual(counts, [1, 2, 3])
  })

  it('reads the whole pass as detecting, because there is no longer a cutting step', async () => {
    const { worker, prisma } = build()
    await worker.tick()
    const statuses = prisma.scanUpdates.map((update) => update['status']).filter(Boolean)
    assert.equal(statuses[0], 'detecting')
    assert.ok(!statuses.includes('segmenting'))
    assert.equal(prisma.finished?.['status'], 'ready')
  })

  it('keeps a piece once, however many pages name it', async () => {
    const { worker, prisma } = build({
      pages: 3,
      // The board's own habit: the piece is specified once and then appears again.
      answers: [answer({ label: 'Chandelier' }), answer({ label: 'Chandeliers' }), answer({ label: 'Stage' })],
    })
    await worker.tick()

    assert.deepEqual(prisma.objects.map((row) => row['label']), ['Chandelier', 'Stage'])
    assert.equal(prisma.finished?.['objectCount'], 2)
  })

  it('stores the page artwork rather than the rendered page when the file carries one', async () => {
    // The artwork is square and the render is not, so the shape says which was used.
    const withArt = build({ artwork: true })
    await withArt.worker.tick()
    assert.equal(withArt.prisma.objects[0]?.['width'], 100)
    assert.equal(withArt.prisma.objects[0]?.['height'], 100)

    const without = build()
    await without.worker.tick()
    assert.equal(without.prisma.objects[0]?.['width'], 400)
    assert.equal(without.prisma.objects[0]?.['height'], 300)
  })

  it('does nothing when another instance already holds the pass', async () => {
    const { worker, prisma } = build()
    prisma.claimable = false
    await worker.tick()
    assert.deepEqual(prisma.scanUpdates, [])
    assert.deepEqual(prisma.objects, [])
  })

  it('releases a pass a dead process left behind, so the board is not blocked for good', async () => {
    const { worker, prisma } = build()
    await worker.tick()

    assert.equal(prisma.sweeps.length, 2, 'a tick sweeps before it claims, once per outcome')
    for (const sweep of prisma.sweeps) {
      const where = sweep.where as { status: { in: string[] }; updatedAt: { lt: Date } }
      assert.deepEqual(where.status.in, [...SCAN_IN_PROGRESS], 'every status that blocks a new scan')
      assert.ok(where.updatedAt.lt < new Date(), 'only passes that have gone quiet')
    }

    // The same rule a pass that ends on its own follows: what it cut out is
    // kept, and only an empty pass is a failure. Never queued again — a rescan
    // spends model calls, and that is the user's decision, not a timer's.
    const [kept, empty] = prisma.sweeps
    assert.deepEqual((kept?.where as { objectCount: unknown }).objectCount, { gt: 0 })
    assert.equal((kept?.data as { status: string }).status, 'ready')
    assert.equal((empty?.where as { objectCount: unknown }).objectCount, 0)
    assert.equal((empty?.data as { status: string }).status, 'failed')
  })

  it('stops before any model call when the board has no stored PDF', async () => {
    const { worker, prisma, openai } = build()
    prisma.board = { fileUrl: null, pageCount: 3, name: 'Old board' }
    await worker.tick()

    assert.equal(prisma.finished?.['status'], 'failed')
    assert.match(String(prisma.finished?.['error']), /no stored PDF/)
    // Nothing was asked of the model, so nothing was billed.
    assert.equal(openai.calls.length, 0)
  })

  it('keeps going when one page will not store, and still finishes ready', async () => {
    const { worker, prisma, storage } = build({ pages: 2, answers: [answer({ label: 'Good' }), answer({ label: 'Bad' })] })
    storage.failOn = 2
    await worker.tick()

    assert.deepEqual(prisma.objects.map((row) => row['label']), ['Good'])
    // One page that would not store is a missing card, not a failed pass.
    assert.equal(prisma.finished?.['status'], 'ready')
    assert.equal(prisma.finished?.['objectCount'], 1)
  })

  it('finishes ready with nothing when the page is a cover rather than a piece', async () => {
    const { worker, prisma } = build({ answers: [answer(null)] })
    await worker.tick()
    assert.equal(prisma.objects.length, 0)
    assert.equal(prisma.finished?.['status'], 'ready')
    assert.equal(prisma.finished?.['objectCount'], 0)
  })

  it('stores what the page said about the piece, and how it was shown', async () => {
    const { worker, prisma } = build({ answers: [answer({ kind: 'scene', note: 'Material: Wood | Finish: Warm Gold' })] })
    await worker.tick()
    assert.equal(prisma.objects[0]?.['kind'], 'scene')
    assert.equal(prisma.objects[0]?.['note'], 'Material: Wood | Finish: Warm Gold')
  })

  it('finishes the pass even when its cost cannot be read', async () => {
    const { worker, prisma } = build({ pages: 2, answers: [answer(), answer({ label: 'Arch' })] })
    prisma.costFails = true
    await worker.tick()

    // The sum is a nicety. Losing it must not strand a pass that did its work,
    // which is what an uncast uuid comparison used to do.
    assert.equal(prisma.finished?.['status'], 'ready')
    assert.equal(prisma.finished?.['objectCount'], 2)
    assert.equal(String(prisma.finished?.['costUsd']), '0')
  })

  it('scans the whole board when no ceiling is configured', async () => {
    const { worker } = build()
    assert.equal(worker.pageTarget(44), 44)
  })

  it('scans no more pages than the ceiling allows', async () => {
    const { worker, prisma } = build({ pages: 9, answers: Array.from({ length: 9 }, () => answer(null)), maxPages: 2 })
    assert.equal(worker.pageTarget(9), 2)
    await worker.tick()
    assert.equal(prisma.scanUpdates.filter((update) => update['pagesScanned'] !== undefined).length, 2)
  })
})
