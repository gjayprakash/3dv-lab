import { ConfigService } from '@nestjs/config'
import type OpenAI from 'openai'
import type { ChatCompletion, ChatCompletionCreateParamsNonStreaming } from 'openai/resources/chat/completions'
import type { PrismaService } from '../../prisma/prisma.service'
import { AiUsageRecorder } from '../ai-usage-recorder.service'
import { MeshPricingService } from '../mesh-pricing.service'
import { MeshUsageClient } from '../mesh-usage.client'
import { MeshService } from '../mesh.service'

type Row = Record<string, unknown>

/**
 * Enough of Prisma for the recorder: rows in a map, updates merged in,
 * `{ increment }` applied, raw SQL and project updates captured for asserting.
 * `failCreate` makes the first write throw, the way a database outage would.
 */
export class FakePrisma {
  readonly events = new Map<string, Row>()
  readonly projectUpdates: Row[] = []
  readonly raw: unknown[][] = []
  failCreate = false
  private counter = 0

  readonly aiUsageEvent = {
    create: async ({ data, select }: { data: Row; select?: Row }): Promise<Row> => {
      if (this.failCreate) throw new Error('database is down')
      this.counter += 1
      const row: Row = {
        status: 'pending',
        costSource: 'estimate',
        attemptNo: 1,
        isRetry: false,
        imageCount: 0,
        enrichAttempts: 0,
        createdAt: new Date(),
        completedAt: null,
        model: null,
        provider: null,
        requestId: null,
        projectId: null,
        sessionId: null,
        costUsd: null,
        platformFeeUsd: null,
        estimatedCostUsd: null,
        errorCode: null,
        errorCategory: null,
        errorMessage: null,
        ...data,
        id: `evt-${this.counter}`,
      }
      this.events.set(row.id as string, row)
      return select ? { id: row.id } : row
    },
    update: async ({ where, data }: { where: { id: string }; data: Row }): Promise<Row> => {
      const row = this.events.get(where.id)
      if (!row) throw new Error(`no row ${where.id}`)
      for (const [key, value] of Object.entries(data)) {
        const increment = value !== null && typeof value === 'object' && 'increment' in value ? (value as { increment: number }).increment : null
        row[key] = increment === null ? value : Number(row[key] ?? 0) + increment
      }
      return row
    },
    findUnique: async ({ where }: { where: { id?: string; requestId?: string } }): Promise<Row | null> => {
      if (where.id) return this.events.get(where.id) ?? null
      return [...this.events.values()].find((row) => row.requestId === where.requestId) ?? null
    },
    findMany: async ({ where }: { where?: { id?: { in: string[] } } } = {}): Promise<Row[]> => {
      const rows = [...this.events.values()]
      const ids = where?.id?.in
      return ids ? rows.filter((row) => ids.includes(row.id as string)) : rows
    },
  }

  readonly project = {
    updateMany: async (args: Row): Promise<{ count: number }> => {
      this.projectUpdates.push(args)
      return { count: 1 }
    },
  }

  readonly user = {
    findUnique: async (): Promise<null> => null,
  }

  $executeRaw = async (_strings: TemplateStringsArray, ...values: unknown[]): Promise<number> => {
    this.raw.push(values)
    return 1
  }

  asService(): PrismaService {
    return this as unknown as PrismaService
  }
}

/** The SDK surface `complete()` touches: `chat.completions.create(...).withResponse()`. */
export class FakeOpenAI {
  lastParams: ChatCompletionCreateParamsNonStreaming | null = null
  error: unknown = null
  data: ChatCompletion = completion('{"ok":true}')
  /** Every request, in order, for a test that makes more than one. */
  readonly calls: ChatCompletionCreateParamsNonStreaming[] = []
  /** Answers taken in turn; `data` is the answer once this runs out. */
  readonly queue: ChatCompletion[] = []

  readonly chat = {
    completions: {
      create: (params: ChatCompletionCreateParamsNonStreaming): { withResponse: () => Promise<{ data: ChatCompletion; response: Response; request_id: string }> } => {
        this.lastParams = params
        this.calls.push(params)
        const answer = this.queue.shift() ?? this.data
        return {
          withResponse: async () => {
            if (this.error) throw this.error
            // The gateway answers with the model it was asked for.
            return { data: { ...answer, model: params.model }, response: new Response(null, { headers: { 'x-request-id': 'req_1' } }), request_id: 'req_1' }
          },
        }
      },
    },
  }
}

export function completion(content: string, model = 'google/gemini-2.5-flash'): ChatCompletion {
  return {
    id: 'cmpl_1',
    object: 'chat.completion',
    created: 0,
    model,
    choices: [{ index: 0, message: { role: 'assistant', content, refusal: null }, finish_reason: 'stop', logprobs: null }],
    usage: {
      prompt_tokens: 100,
      completion_tokens: 50,
      total_tokens: 150,
      // Mesh's naming; the SDK's own type does not know these fields.
      ...({ input_tokens_details: { cached_tokens: 20, image_tokens: 0 } } as object),
    },
  }
}

/** A `MeshService` whose client is the fake, behind the same meter. */
export class TestMeshService extends MeshService {
  static fake: FakeOpenAI = new FakeOpenAI()

  protected override buildClient(): OpenAI {
    return TestMeshService.fake as unknown as OpenAI
  }
}

export interface Harness {
  readonly prisma: FakePrisma
  readonly openai: FakeOpenAI
  readonly recorder: AiUsageRecorder
  readonly mesh: TestMeshService
  /** Every day-row delta the recorder asked for, in order. */
  readonly rollups: { readonly key: Parameters<AiUsageRecorder['rollup']>[0]; readonly delta: Parameters<AiUsageRecorder['rollup']>[1] }[]
  /** The price list behind `mesh`, so a test can say what a model costs and can take. */
  readonly pricing: MeshPricingService
}

export function harness(): Harness {
  const config = new ConfigService({ MESH_API_KEY: 'test-key' })
  const prisma = new FakePrisma()
  const pricing = new MeshPricingService(new MeshUsageClient(new ConfigService({})))
  pricing.setPrices([['google/gemini-2.5-flash', { promptUsdPer1m: '0.30', completionUsdPer1m: '2.50' }]])
  const recorder = new AiUsageRecorder(prisma.asService(), pricing)
  const rollups: Harness['rollups'] = []
  // The upsert itself is SQL; what a test can check is what it was asked to add.
  recorder.rollup = async (key, delta) => {
    rollups.push({ key, delta })
  }
  const openai = new FakeOpenAI()
  TestMeshService.fake = openai
  const mesh = new TestMeshService(config, recorder, pricing)
  return { prisma, openai, recorder, mesh, rollups, pricing }
}

export const CTX = { userId: 'user-1', projectId: 'project-1', sessionId: 'tab-1', feature: 'decorate', purpose: 'plan' } as const

export const PARAMS: ChatCompletionCreateParamsNonStreaming = {
  model: 'google/gemini-2.5-flash',
  messages: [
    { role: 'system', content: 'be brief' },
    { role: 'user', content: [{ type: 'text', text: 'hi' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }] },
  ],
}
