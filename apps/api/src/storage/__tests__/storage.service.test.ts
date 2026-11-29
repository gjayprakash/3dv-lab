import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { BadGatewayException, ServiceUnavailableException } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type { S3Client } from '@aws-sdk/client-s3'
import { StorageService } from '../storage.service'

/** The one method the service uses on the client, recording what it was sent. */
class FakeS3 {
  readonly sent: Record<string, unknown>[] = []
  fail = false
  async send(command: { input: Record<string, unknown>; constructor: { name: string } }): Promise<Record<string, never>> {
    if (this.fail) throw new Error('bucket refused')
    this.sent.push({ command: command.constructor.name, ...command.input })
    return {}
  }
}

class TestStorage extends StorageService {
  static fake = new FakeS3()
  protected override buildClient(): S3Client {
    return TestStorage.fake as unknown as S3Client
  }
}

const CONFIGURED = { S3_BUCKET: 'venue-files', AWS_REGION: 'ap-south-1', AWS_ACCESS_KEY_ID: 'AKIA-test', AWS_SECRET_ACCESS_KEY: 'secret' }

function storage(env: Record<string, string>): { storage: TestStorage; fake: FakeS3 } {
  const fake = new FakeS3()
  TestStorage.fake = fake
  return { storage: new TestStorage(new ConfigService(env)), fake }
}

/** ConfigService falls back to process.env; the shell running these tests may well have the bucket configured. */
const ENV_KEYS = ['S3_BUCKET', 'AWS_REGION', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'S3_PUBLIC_BASE_URL'] as const
const saved = new Map<string, string | undefined>()

describe('StorageService', () => {
  before(() => {
    for (const key of ENV_KEYS) {
      saved.set(key, process.env[key])
      delete process.env[key]
    }
  })
  after(() => {
    for (const key of ENV_KEYS) {
      const value = saved.get(key)
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })

  it('is unconfigured without all four variables, and then refuses uploads with a 503 that names them', async () => {
    const { storage: s } = storage({ S3_BUCKET: 'venue-files' })
    assert.equal(s.configured, false)
    await assert.rejects(
      s.store('floorplans', 'user-1', Buffer.from('%PDF-'), 'application/pdf', 'pdf'),
      (error: unknown) => error instanceof ServiceUnavailableException && /S3_BUCKET/.test(error.message),
    )
    // Deleting and asking about a URL stay harmless.
    await s.remove('floorplans/user-1/x.pdf')
    assert.equal(s.owns('https://anything/x'), false)
    assert.throws(() => s.publicUrl('x'))
  })

  it('names objects by kind, owner and a fresh id, and reads them back at the bucket URL', async () => {
    const { storage: s, fake } = storage(CONFIGURED)
    assert.equal(s.configured, true)
    const key = s.keyFor('moodboards', 'user-1', '.pdf')
    assert.match(key, /^moodboards\/user-1\/[0-9a-f-]{36}\.pdf$/)
    assert.equal(s.publicUrl(key), `https://venue-files.s3.ap-south-1.amazonaws.com/${key}`)

    const stored = await s.store('floorplans', 'user-2', Buffer.from('%PDF-1.4'), 'application/pdf', 'pdf')
    assert.equal(stored.size, 8)
    assert.equal(stored.url, s.publicUrl(stored.key))
    assert.equal(fake.sent.length, 1)
    assert.equal(fake.sent[0]?.command, 'PutObjectCommand')
    assert.equal(fake.sent[0]?.Bucket, 'venue-files')
    assert.equal(fake.sent[0]?.ContentType, 'application/pdf')
    assert.match(String(fake.sent[0]?.CacheControl), /immutable/)
  })

  it('turns a refusing bucket into a 502 the client can show', async () => {
    const { storage: s, fake } = storage(CONFIGURED)
    fake.fail = true
    await assert.rejects(s.store('floorplans', 'user-1', Buffer.from('%PDF-'), 'application/pdf', 'pdf'), (error: unknown) => error instanceof BadGatewayException)
  })

  it('knows its own URLs and no others', () => {
    const { storage: s } = storage(CONFIGURED)
    assert.equal(s.owns('https://venue-files.s3.ap-south-1.amazonaws.com/moodboards/u/x.jpg'), true)
    assert.equal(s.owns('https://venue-files.s3.ap-south-1.amazonaws.com.evil.com/x.jpg'), false)
    assert.equal(s.owns('https://other-bucket.s3.ap-south-1.amazonaws.com/x.jpg'), false)
  })

  it('serves from a CDN base when one is configured', () => {
    const { storage: s } = storage({ ...CONFIGURED, S3_PUBLIC_BASE_URL: 'https://cdn.example.com/' })
    assert.equal(s.publicUrl('a/b.pdf'), 'https://cdn.example.com/a/b.pdf')
  })

  it('deletes by key and swallows a refusal', async () => {
    const { storage: s, fake } = storage(CONFIGURED)
    await s.remove('floorplans/user-1/x.pdf')
    assert.equal(fake.sent[0]?.command, 'DeleteObjectCommand')
    assert.equal(fake.sent[0]?.Key, 'floorplans/user-1/x.pdf')
    fake.fail = true
    await s.remove('floorplans/user-1/y.pdf')
    await s.remove(null)
  })
})
