import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, it } from 'node:test'
import { ConfigService } from '@nestjs/config'
import { Prisma } from '@prisma/client'
import sharp from 'sharp'
import type { DesignBrief, LookCheck } from '@venue/shared'
import type { PrismaService } from '../../prisma/prisma.service'
import type { StorageService } from '../../storage/storage.service'
import { harness } from '../../mesh/__tests__/fakes'
import type { BriefInputs, BriefWriter } from '../brief'
import type { ImageRenderer, RenderInput, RenderResult } from '../renderer'
import { CLEAN_PROMPT, PRESERVATION_FIXED } from '../renderer'
import type { LookInputs, LookJudge } from '../still-check'
import { VisualiseWorkerService, better, paletteOf, readBrief } from '../visualise-worker.service'

type Row = Record<string, unknown>

const BRIEF: DesignBrief = {
  venueRead: { kind: 'hall', focalArea: 'stage', lighting: 'warm', keep: ['the pillars'], alreadyDecorated: false, decoratedReason: '' },
  lighting: { timeOfDay: 'night', source: 'string lights', reason: 'the notes say night' },
  mustShow: [{ objectId: 'obj-lantern', label: 'brass lantern' }],
  mayOmit: [],
  concept: 'A marigold pheras.',
  editPrompt: 'LIGHTING: night. ARCHITECTURE: the pillars unchanged. GROUND: rows of ivory chairs. STAGE: a mandap with a brass lantern and marigold garlands.',
  negativePrompt: 'no people',
  palette: ['#f2a900'],
  pieces: ['Four-Pillar Mandap'],
}

const PASS: LookCheck = { verdict: 'pass', frameKept: true, edgeAgreement: 0.9, sameVenue: true, keepMissing: [], addedArchitecture: [], timeOfDay: 'night', lightingMatches: true, shown: ['brass lantern'], missing: [], people: false, text: false, notes: [], method: 'judge' }
const DRIFT: LookCheck = { ...PASS, verdict: 'drift', edgeAgreement: 0.5, lightingMatches: false, timeOfDay: 'afternoon', notes: ['afternoon light where night was asked for'] }

const VENUE_URL = 'https://bucket.test/visualise/user-1/venue.jpg'
const CLEANED_URL = 'https://bucket.test/visualise/user-1/cleaned.jpg'
const REFERENCE_URL = 'https://bucket.test/visualise/user-1/reference.jpg'
const BOARD_URL = 'https://bucket.test/boards/user-1/page.jpg'
const LANTERN_URL = 'https://bucket.test/boards/user-1/lantern.jpg'

/** Enough of Prisma for one run: the row, its outputs, and the statuses it passed through. */
class FakePrisma {
  row: Row
  readonly statuses: string[] = []
  readonly outputs: Row[] = []
  readonly sweeps: Row[] = []
  /** What the cost query answers, as the `SUM(...)::text` the worker reads. */
  total = '0.0475'
  readonly rawIds: unknown[] = []

  constructor(row: Row) {
    this.row = row
  }

  readonly visualisation = {
    findUnique: async (): Promise<Row> => ({ ...this.row, moodBoard: this.row.moodBoard ?? null }),
    update: async ({ data }: { data: Row }): Promise<Row> => {
      if (typeof data.status === 'string') this.statuses.push(data.status)
      this.row = { ...this.row, ...data }
      return this.row
    },
    updateMany: async (args: Row): Promise<{ count: number }> => {
      this.sweeps.push(args)
      return { count: 0 }
    },
  }

  /** The canvas a clean job works on; the run tests carry theirs on the row instead. */
  canvas: Row | null = null
  readonly canvasUpdates: Row[] = []
  readonly visualiseCanvas = {
    findUnique: async (): Promise<Row | null> => this.canvas,
    update: async ({ data }: { data: Row }): Promise<Row> => {
      this.canvasUpdates.push(data)
      this.canvas = { ...(this.canvas ?? {}), ...data }
      return this.canvas
    },
    updateMany: async (args: Row): Promise<{ count: number }> => {
      this.sweeps.push(args)
      return { count: 0 }
    },
  }

  readonly visualisationOutput = {
    create: async ({ data }: { data: Row }): Promise<Row> => {
      const row = { id: `out-${this.outputs.length + 1}`, ...data }
      this.outputs.push(row)
      return row
    },
    findUnique: async ({ where }: { where: { id: string } }): Promise<Row | null> => this.outputs.find((output) => output.id === where.id) ?? null,
    update: async ({ where, data }: { where: { id: string }; data: Row }): Promise<Row> => {
      const index = this.outputs.findIndex((output) => output.id === where.id)
      const next = { ...(this.outputs[index] ?? {}), ...data }
      this.outputs[index] = next
      return next
    },
  }

  $queryRaw = async (_strings: TemplateStringsArray, ...values: unknown[]): Promise<{ total: string }[]> => {
    this.rawIds.push(values[0])
    return [{ total: this.total }]
  }

  asService(): PrismaService {
    return this as unknown as PrismaService
  }
}

class FakeStorage {
  readonly stored: { kind: string; bytes: number }[] = []
  readonly removed: string[] = []
  owns(url: string): boolean {
    return url.startsWith('https://bucket.test/')
  }
  async remove(key: string): Promise<void> {
    this.removed.push(key)
  }
  async store(kind: string, _owner: string, body: Buffer): Promise<{ url: string; key: string; size: number }> {
    this.stored.push({ kind, bytes: body.length })
    return { url: `https://bucket.test/${kind}/out-${this.stored.length}.jpg`, key: `${kind}/out-${this.stored.length}.jpg`, size: body.length }
  }
  asService(): StorageService {
    return this as unknown as StorageService
  }
}

class FakeRenderer implements ImageRenderer {
  readonly name = 'fake'
  readonly model = 'fake/edit'
  configured = true
  reason: string | null = null
  fail: Error | null = null
  readonly calls: RenderInput[] = []
  pricePerImage(): Prisma.Decimal | null {
    return new Prisma.Decimal('0.01')
  }
  async render(input: RenderInput): Promise<RenderResult> {
    this.calls.push(input)
    if (this.fail) throw this.fail
    const buffer = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#a52a2a' } }).jpeg().toBuffer()
    return {
      images: Array.from({ length: input.count }, (_, index) => ({ buffer, seed: 100 + index })),
      costUsd: new Prisma.Decimal('0.01').mul(input.count),
      provider: 'fake',
      model: 'fake/edit',
    }
  }
}

/** The gate, answering from a queue: the first look gets the first verdict, and so on; `PASS` once the queue is empty. */
class FakeJudge {
  readonly model = 'fake/judge'
  readonly calls: LookInputs[] = []
  verdicts: LookCheck[] = []
  eventId: string | null = null
  async check(_ctx: unknown, input: LookInputs): Promise<{ check: LookCheck; eventId: string | null }> {
    this.calls.push(input)
    return { check: this.verdicts.shift() ?? PASS, eventId: this.eventId }
  }
  asService(): LookJudge {
    return this as unknown as LookJudge
  }
}

class FakeBriefs {
  calls = 0
  fail: Error | null = null
  readonly model = 'fake/brief'
  /** What the stylist was shown on the last call. */
  inputs: BriefInputs | null = null
  async write(_ctx: unknown, inputs: BriefInputs): Promise<{ brief: DesignBrief; eventIds: (string | null)[] }> {
    this.calls += 1
    this.inputs = inputs
    if (this.fail) throw this.fail
    return { brief: BRIEF, eventIds: ['evt-brief'] }
  }
  asService(): BriefWriter {
    return this as unknown as BriefWriter
  }
}

function row(overrides: Row = {}): Row {
  return {
    id: 'vis-1',
    ownerId: 'user-1',
    canvasId: 'canvas-1',
    // The photo is the canvas's; the worker reads it through the relation.
    canvas: { id: 'canvas-1', venueUrl: VENUE_URL, venueWidth: 320, venueHeight: 240 },
    referenceUrl: null,
    moodBoardId: null,
    presetId: null,
    moodBoard: null,
    eventFunction: 'pheras',
    areaKind: 'hall',
    notes: null,
    brief: null,
    status: 'briefing',
    requested: 2,
    ...overrides,
  }
}

interface Rig {
  readonly prisma: FakePrisma
  readonly storage: FakeStorage
  readonly renderer: FakeRenderer
  readonly briefs: FakeBriefs
  readonly judge: FakeJudge
  readonly worker: VisualiseWorkerService
}

function rig(start: Row, env: Record<string, string> = {}): Rig {
  const prisma = new FakePrisma(start)
  const storage = new FakeStorage()
  const renderer = new FakeRenderer()
  const briefs = new FakeBriefs()
  const judge = new FakeJudge()
  const { mesh } = harness()
  const worker = new VisualiseWorkerService(prisma.asService(), storage.asService(), mesh, briefs.asService(), judge.asService(), renderer, new ConfigService({ VISUALISE_CONCURRENCY: '1', ...env }))
  return { prisma, storage, renderer, briefs, judge, worker }
}

/** A board on the row: its page, and one scanned piece the brief promises. */
function board(): Row {
  return {
    id: 'board-1',
    name: 'Garden Soirée',
    previewUrl: BOARD_URL,
    swatches: [{ hex: '#c9a227' }],
    scans: [{ objects: [{ id: 'obj-lantern', label: 'brass lantern', category: 'lighting', kind: 'item', colors: ['#c9a227'], note: null, imageUrl: LANTERN_URL }, { id: 'obj-scene', label: 'a dressed table', category: 'tables', kind: 'scene', colors: [], note: null, imageUrl: LANTERN_URL }] }],
  }
}

/** `run` is private and claimed rows come from SQL; drive it directly, the way the tick would. */
async function run(r: Rig): Promise<void> {
  await (r.worker as unknown as { run(c: { id: string; ownerId: string }): Promise<void> }).run({ id: 'vis-1', ownerId: 'user-1' })
}

describe('VisualiseWorkerService', () => {
  const realFetch = globalThis.fetch
  let venueBytes: Buffer
  let cleanedBytes: Buffer
  let boardBytes: Buffer
  let lanternBytes: Buffer

  beforeEach(async () => {
    venueBytes = await sharp({ create: { width: 320, height: 240, channels: 3, background: '#888' } }).jpeg().toBuffer()
    cleanedBytes = await sharp({ create: { width: 320, height: 240, channels: 3, background: '#eee' } }).jpeg().toBuffer()
    boardBytes = await sharp({ create: { width: 100, height: 100, channels: 3, background: '#fdf6e3' } }).jpeg().toBuffer()
    lanternBytes = await sharp({ create: { width: 40, height: 60, channels: 3, background: '#c9a227' } }).jpeg().toBuffer()
    // The worker reads the stored photos back from the bucket over HTTP; the cleaned one is told apart by its bytes.
    globalThis.fetch = (async (url: string | URL | Request) => {
      const href = String(url)
      if (href === CLEANED_URL) return new Response(new Uint8Array(cleanedBytes), { status: 200 })
      if (href === BOARD_URL) return new Response(new Uint8Array(boardBytes), { status: 200 })
      if (href === LANTERN_URL) return new Response(new Uint8Array(lanternBytes), { status: 200 })
      if (href.startsWith('https://bucket.test/')) return new Response(new Uint8Array(venueBytes), { status: 200 })
      throw new Error(`unexpected fetch ${href}`)
    }) as typeof fetch
  })

  afterEach(() => {
    globalThis.fetch = realFetch
  })

  it('writes the brief, renders, stores every look and ends ready with the cost read back', async () => {
    // Briefed here, so the stylist's own words can be looked for in what the renderer was sent.
    const r = rig(row(), { VISUALISE_RENDER_MODE: 'briefed' })
    await run(r)
    assert.equal(r.briefs.calls, 1)
    assert.deepEqual(r.prisma.statuses, ['rendering', 'ready'])
    assert.equal(r.renderer.calls.length, 1)
    assert.equal(r.renderer.calls[0]?.count, 2)
    assert.ok(r.renderer.calls[0]?.prompt.startsWith(PRESERVATION_FIXED), 'the fixed rule opens every render prompt')
    assert.match(r.renderer.calls[0]?.prompt ?? '', /Change the time of day to night: string lights/)
    assert.match(r.renderer.calls[0]?.prompt ?? '', /pillars unchanged/)
    assert.deepEqual(r.renderer.calls[0]?.aspect, { width: 320, height: 240 }, 'the venue’s own shape, read from its bytes')
    assert.equal(r.prisma.outputs.length, 2)
    assert.deepEqual(r.prisma.outputs.map((o) => o.seed), [100, 101])
    // Every look carries the gate's verdict and which attempt it is.
    assert.deepEqual(r.prisma.outputs.map((o) => (o.check as LookCheck).verdict), ['pass', 'pass'])
    assert.deepEqual(r.prisma.outputs.map((o) => o.attempt), [1, 1])
    assert.equal(r.judge.calls.length, 2)
    assert.equal(r.storage.stored.length, 2)
    assert.ok(r.storage.stored.every((s) => s.kind === 'visualise'))
    assert.equal(r.prisma.row.status, 'ready')
    assert.equal(r.prisma.row.error, null)
    assert.equal(String(r.prisma.row.costUsd), '0.0475')
    // The brief and the render are both on the bill.
    assert.deepEqual(r.prisma.rawIds[0], ['evt-brief', 'evt-1'])
  })

  it('renders direct by default: the rule, the light, the roles, the concept and the notes — not the edit prompt', async () => {
    const r = rig(row({ notes: 'night time please' }))
    await run(r)
    const prompt = r.renderer.calls[0]?.prompt ?? ''
    assert.ok(prompt.startsWith(PRESERVATION_FIXED))
    assert.match(prompt, /A marigold pheras\./)
    assert.match(prompt, /The couple's own notes, to be followed exactly: night time please/)
    assert.equal(prompt.includes('ARCHITECTURE:'), false)
  })

  it('shows the stylist a house preset as a board when the run names one', async () => {
    const r = rig(row({ presetId: 'ivory-mandap' }))
    await run(r)
    assert.equal(r.briefs.calls, 1)
    const board = r.briefs.inputs?.board
    assert.equal(board?.name, 'Ivory Mandap')
    assert.equal(board?.previewUrl, null)
    assert.deepEqual(board?.palette, ['#f6f1e8', '#f4c2c2', '#c9a227', '#8d6e63'])
    assert.deepEqual(board?.objects.map((o) => o.label), ['Four-Pillar Mandap', 'Ceremony Chair', 'Aisle Runner'])
    assert.match(board?.direction ?? '', /four-pillar mandap/)
    assert.equal(r.prisma.row.status, 'ready')
  })

  it('keeps the brief and ends failed when the render throws after a good brief', async () => {
    const r = rig(row())
    r.renderer.fail = new Error('gpu on fire')
    await run(r)
    assert.equal(r.prisma.row.status, 'failed')
    assert.match(String(r.prisma.row.error), /gpu on fire/)
    // Paid for once; a regenerate must not pay for it again.
    assert.deepEqual(r.prisma.row.brief, BRIEF)
    assert.equal(r.prisma.outputs.length, 0)
    assert.deepEqual(r.prisma.statuses, ['rendering', 'failed'])
  })

  it('skips the stylist entirely when the row already carries a brief', async () => {
    const r = rig(row({ brief: BRIEF }))
    await run(r)
    assert.equal(r.briefs.calls, 0)
    assert.deepEqual(r.prisma.statuses, ['rendering', 'ready'])
    assert.equal(r.prisma.outputs.length, 2)
    // Only the render is on this run's bill.
    assert.deepEqual(r.prisma.rawIds[0], ['evt-1'])
  })

  it('ends failed without rendering when the brief itself fails', async () => {
    const r = rig(row())
    r.briefs.fail = new Error('The stylist model did not return a usable brief.')
    await run(r)
    assert.equal(r.renderer.calls.length, 0)
    assert.equal(r.prisma.row.status, 'failed')
    assert.match(String(r.prisma.row.error), /usable brief/)
  })

  it('ends failed, naming the missing configuration, when the renderer is not set up — and keeps the brief', async () => {
    const r = rig(row())
    r.renderer.configured = false
    r.renderer.reason = 'MESH_API_KEY is missing'
    await run(r)
    assert.equal(r.renderer.calls.length, 0)
    assert.equal(r.prisma.row.status, 'failed')
    assert.match(String(r.prisma.row.error), /MESH_API_KEY is missing/)
    assert.deepEqual(r.prisma.row.brief, BRIEF)
  })

  it('refuses to read a photo that is not in our bucket', async () => {
    const r = rig(row({ canvas: { id: 'canvas-1', venueUrl: 'https://evil.example/photo.jpg', venueWidth: 320, venueHeight: 240 } }))
    await run(r)
    assert.equal(r.prisma.row.status, 'failed')
    assert.match(String(r.prisma.row.error), /only read files this server stored/)
  })

  it('sweeps abandoned runs and cleans as failed, never back to pending', async () => {
    const r = rig(row())
    await (r.worker as unknown as { releaseAbandoned(): Promise<void> }).releaseAbandoned()
    assert.equal(r.prisma.sweeps.length, 2)
    const sweep = r.prisma.sweeps[0] as { where: { status: { in: string[] } }; data: { status: string } }
    assert.equal(sweep.data.status, 'failed')
    assert.ok(!sweep.where.status.in.includes('pending'), 'a pending row is waiting, not abandoned')
    assert.ok(sweep.where.status.in.includes('rendering'))
    const cleanSweep = r.prisma.sweeps[1] as { where: { cleanStatus: string }; data: { cleanStatus: string } }
    assert.equal(cleanSweep.where.cleanStatus, 'running')
    assert.equal(cleanSweep.data.cleanStatus, 'failed')
  })

  it('renders from the cleaned photo once it is the base, and from the original otherwise', async () => {
    const cleanedBase = rig(row({ canvas: { id: 'canvas-1', venueUrl: VENUE_URL, cleanedUrl: CLEANED_URL, baseImage: 'cleaned' } }))
    await run(cleanedBase)
    assert.ok(cleanedBase.renderer.calls[0]?.venue.equals(cleanedBytes), 'the renderer was handed the cleaned photo')
    assert.ok(cleanedBase.briefs.inputs?.venue.equals(cleanedBytes), 'so was the stylist')

    const originalBase = rig(row({ canvas: { id: 'canvas-1', venueUrl: VENUE_URL, cleanedUrl: CLEANED_URL, baseImage: 'original' } }))
    await run(originalBase)
    assert.ok(originalBase.renderer.calls[0]?.venue.equals(venueBytes), 'a cleaned photo that is not the base is left alone')
  })

  it('never drops a promised piece: ten cut-outs go as their own pictures, and the board’s six pages as one sheet when they would not fit', async () => {
    const items = Array.from({ length: 10 }, (_, i) => ({ id: `obj-${i}`, label: `piece ${i}`, category: 'props', kind: 'item', colors: [], note: null, imageUrl: LANTERN_URL }))
    const scenes = Array.from({ length: 6 }, (_, i) => ({ id: `scene-${i}`, label: `setting ${i}`, category: 'tables', kind: 'scene', colors: [], note: null, imageUrl: LANTERN_URL }))
    const brief = { ...BRIEF, mustShow: items.map((item) => ({ objectId: item.id, label: item.label })) }
    const big = rig(row({ moodBoardId: 'board-1', moodBoard: { ...board(), scans: [{ objects: [...items, ...scenes] }] }, brief }))
    await run(big)
    const sent = big.renderer.calls[0]!
    const names = sent.references.map((reference) => `${reference.role}: ${reference.name}`)
    assert.equal(names.length, 11, 'one sheet and ten pieces')
    assert.equal(names[0], 'style: the mood board')
    assert.deepEqual(sent.references[0]?.shows, scenes.map((scene) => scene.label))
    assert.deepEqual(names.slice(1), items.map((item) => `object: ${item.label}`))
    assert.equal(big.judge.calls[0]?.mustShow.length, 10)

    // With room for them, the pages come one by one instead.
    const small = rig(row({ moodBoardId: 'board-1', moodBoard: { ...board(), scans: [{ objects: [...items, ...scenes.slice(0, 2)] }] }, brief }))
    await run(small)
    const spread = small.renderer.calls[0]!.references.map((reference) => `${reference.role}: ${reference.name}`)
    assert.equal(spread.length, 12)
    assert.deepEqual(spread.slice(0, 2), ['style: the mood board page “setting 0”', 'style: the mood board page “setting 1”'])
  })

  it('hands a reference run its reference photo to the stylist, and to the renderer as the one style picture', async () => {
    const r = rig(row({ referenceUrl: REFERENCE_URL }))
    await run(r)
    assert.ok(r.briefs.inputs?.reference, 'the stylist saw the reference')
    assert.equal(r.briefs.inputs?.board, null)
    assert.ok(r.renderer.calls[0]?.venue.equals(venueBytes))
    assert.deepEqual(r.renderer.calls[0]?.references.map((reference) => `${reference.role}: ${reference.name}`), ['style: the reference photo'])
    assert.equal(r.prisma.row.status, 'ready')
  })

  it('shows the renderer the board’s page as the style and the promised pieces as their own cut-outs, and the judge the same pieces', async () => {
    const r = rig(row({ moodBoardId: 'board-1', moodBoard: board(), notes: 'night time' }))
    await run(r)
    const sent = r.renderer.calls[0]!
    assert.deepEqual(sent.references.map((reference) => `${reference.role}: ${reference.name}`), ['style: the mood board page “a dressed table”', 'object: brass lantern'])
    // The board goes as its scene pages, each named, not its cover: the fixture's one scene page is the lantern picture.
    assert.ok(sent.references[0]?.image.equals(lanternBytes))
    assert.ok(sent.references[1]?.image.equals(lanternBytes))
    // And the stylist was shown the same sheet rather than the cover.
    assert.match(String(r.briefs.inputs?.board?.previewUrl), /^data:image\/jpeg;base64,/)
    // Named in the prompt by role, with the venue said to be last.
    assert.match(sent.prompt, /The last image \(image 3\) is the venue photograph/)
    assert.match(sent.prompt, /"The mood board page “a dressed table”" \(image 1\)/)
    assert.match(sent.prompt, /"Brass lantern" \(image 2\)/)
    // The stylist was told which pieces exist, by id, and the judge is shown the promised one.
    assert.deepEqual(r.briefs.inputs?.board?.objects.map((object) => object.id), ['obj-lantern', 'obj-scene'])
    assert.deepEqual(r.judge.calls[0]?.mustShow.map((piece) => piece.label), ['brass lantern'])
    assert.ok(r.judge.calls[0]?.mustShow[0]?.image?.equals(lanternBytes))
    assert.equal(r.judge.calls[0]?.timeOfDay, 'night')
  })

  it('never sends a board page or a cut-out that is not in our bucket', async () => {
    const foreign = board()
    foreign.previewUrl = 'https://evil.example/page.jpg'
    ;(foreign.scans as Row[])[0]!.objects = [{ id: 'obj-lantern', label: 'brass lantern', category: 'lighting', kind: 'item', colors: [], note: null, imageUrl: 'https://evil.example/lantern.jpg' }]
    const r = rig(row({ moodBoardId: 'board-1', moodBoard: foreign }))
    await run(r)
    assert.equal(r.prisma.row.status, 'ready')
    assert.deepEqual(r.renderer.calls[0]?.references, [])
    assert.equal(r.judge.calls[0]?.mustShow[0]?.image, null, 'the judge knows the piece by name only')
  })

  it('renders a drifted look once more, stricter, and keeps the better attempt as attempt 2', async () => {
    const r = rig(row({ requested: 1 }))
    r.judge.verdicts = [DRIFT, PASS]
    await run(r)
    assert.equal(r.renderer.calls.length, 2)
    assert.equal(r.renderer.calls[1]?.count, 1)
    assert.match(r.renderer.calls[1]?.prompt ?? '', /Place every listed piece; do not substitute similar ones/)
    assert.equal(typeof r.renderer.calls[1]?.seed, 'number', 'a new seed, or it is the same picture again')
    assert.equal(r.prisma.outputs.length, 1)
    assert.equal((r.prisma.outputs[0]?.check as LookCheck).verdict, 'pass')
    assert.equal(r.prisma.outputs[0]?.attempt, 2)
    assert.equal(r.storage.stored.length, 1, 'only the kept attempt is stored')
    assert.equal(r.prisma.row.status, 'ready')
  })

  it('keeps the first attempt, verdict and all, when the retry is no better — and never hides the verdict', async () => {
    const r = rig(row({ requested: 1 }))
    const worse: LookCheck = { ...DRIFT, edgeAgreement: 0.3 }
    r.judge.verdicts = [DRIFT, worse]
    await run(r)
    assert.equal(r.renderer.calls.length, 2)
    assert.equal(r.prisma.outputs.length, 1)
    assert.deepEqual(r.prisma.outputs[0]?.check, DRIFT)
    assert.equal(r.prisma.outputs[0]?.attempt, 2)
    assert.equal(r.prisma.row.status, 'ready', 'a flagged look is shown, not failed')
  })

  it('"Try again" renders one named look once more and replaces it only when the new attempt judged better', async () => {
    const r = rig(row({ brief: BRIEF, status: 'briefing', retryOutputId: 'out-1', costUsd: new Prisma.Decimal('0.10') }))
    r.prisma.outputs.push({ id: 'out-1', visualisationId: 'vis-1', url: 'https://bucket.test/visualise/old.jpg', key: 'visualise/old.jpg', seed: 1, width: 320, height: 240, check: DRIFT, attempt: 1 })
    r.judge.verdicts = [PASS]
    await run(r)
    assert.equal(r.briefs.calls, 0, 'the brief is not paid for again')
    assert.equal(r.renderer.calls.length, 1)
    assert.equal(r.renderer.calls[0]?.count, 1)
    assert.match(r.renderer.calls[0]?.prompt ?? '', /Place every listed piece/)
    const output = r.prisma.outputs[0]!
    assert.equal((output.check as LookCheck).verdict, 'pass')
    assert.equal(output.attempt, 2)
    assert.match(String(output.url), /^https:\/\/bucket\.test\/visualise\/out-/)
    assert.deepEqual(r.storage.removed, ['visualise/old.jpg'], 'the replaced file does not linger')
    assert.equal(r.prisma.row.status, 'ready')
    assert.equal(r.prisma.row.retryOutputId, null)
    // The run's bill grows by this attempt rather than being replaced by it.
    assert.deepEqual(r.prisma.row.costUsd, { increment: new Prisma.Decimal('0.0475') })
  })

  it('cleans a canvas: one image with the stripping instruction, kept beside the original and made the base', async () => {
    const r = rig(row())
    r.prisma.canvas = { id: 'canvas-1', ownerId: 'user-1', venueUrl: VENUE_URL, cleanStatus: 'running', baseImage: 'original' }
    await (r.worker as unknown as { runClean(c: { id: string; ownerId: string }): Promise<void> }).runClean({ id: 'canvas-1', ownerId: 'user-1' })
    assert.equal(r.renderer.calls.length, 1)
    assert.equal(r.renderer.calls[0]?.prompt, CLEAN_PROMPT)
    assert.equal(r.renderer.calls[0]?.count, 1)
    // The same renderer as a look: the venue alone, in its own shape, nothing beside it.
    assert.deepEqual(r.renderer.calls[0]?.references, [])
    assert.deepEqual(r.renderer.calls[0]?.aspect, { width: 320, height: 240 })
    assert.equal(r.judge.calls.length, 0, 'a clean is not judged')
    assert.equal(r.storage.stored.length, 1)
    const canvas = r.prisma.canvas as Record<string, unknown>
    assert.equal(canvas.venueUrl, VENUE_URL, 'the upload is never overwritten')
    assert.match(String(canvas.cleanedUrl), /^https:\/\/bucket\.test\/visualise\//)
    assert.equal(canvas.cleanStatus, 'ready')
    assert.equal(canvas.baseImage, 'cleaned')
    assert.equal(String(canvas.cleanCostUsd), '0.0475')
    // Metered under its own purpose, with the render's real cost.
    assert.deepEqual(r.prisma.rawIds[0], ['evt-1'])
  })

  it('a clean that fails keeps the original as the base and says why', async () => {
    const r = rig(row())
    r.prisma.canvas = { id: 'canvas-1', ownerId: 'user-1', venueUrl: VENUE_URL, cleanStatus: 'running', baseImage: 'original' }
    r.renderer.fail = new Error('The image model refused the render (429): rate limited')
    await (r.worker as unknown as { runClean(c: { id: string; ownerId: string }): Promise<void> }).runClean({ id: 'canvas-1', ownerId: 'user-1' })
    const canvas = r.prisma.canvas as Record<string, unknown>
    assert.equal(canvas.cleanStatus, 'failed')
    assert.match(String(canvas.cleanError), /429/)
    assert.equal(canvas.cleanedUrl, undefined)
    assert.equal(canvas.baseImage, 'original')
  })
})

describe('the helpers that read columns', () => {
  it('readBrief trusts nothing: a malformed column is no brief', () => {
    assert.equal(readBrief(null), null)
    assert.equal(readBrief({ concept: 'x' }), null)
    assert.deepEqual(readBrief(BRIEF), BRIEF)
  })

  it('readBrief still reads a brief written before the lighting decision existed, as photographed', () => {
    const { lighting: _lighting, mustShow: _mustShow, mayOmit: _mayOmit, ...older } = BRIEF
    const read = readBrief(older)
    assert.equal(read?.lighting.timeOfDay, 'as-photographed')
    assert.deepEqual(read?.mustShow, [])
  })

  it('better: pass over drift over unchecked over fail, then the one that kept more of the room', () => {
    assert.equal(better(PASS, DRIFT), true)
    assert.equal(better(DRIFT, PASS), false)
    assert.equal(better({ ...DRIFT, edgeAgreement: 0.7 }, DRIFT), true)
    assert.equal(better({ ...PASS, verdict: 'unchecked' }, { ...PASS, verdict: 'fail' }), true)
  })

  it('paletteOf reads hexes off a Swatch[] column and ignores the rest', () => {
    assert.deepEqual(paletteOf([{ hex: '#F2A900', weight: 0.5 }, { hex: 'red' }, 'x', { hex: '#abcdef' }]), ['#f2a900', '#abcdef'])
    assert.deepEqual(paletteOf('not a list'), [])
  })
})
