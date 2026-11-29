import { randomUUID } from 'node:crypto'
import { BadGatewayException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { DeleteObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'

/** Top-level folders in the bucket, one per kind of upload, so the layout reads by eye. */
export type StorageKind = 'floorplans' | 'moodboards' | 'decor' | 'scans' | 'visualise'

export interface StoredFile {
  /** The object's key, kept on the row so the file can be deleted with it. */
  readonly key: string
  /** Where the browser reads it. The bucket is public-read, so this is plain and permanent. */
  readonly url: string
  readonly size: number
}

/**
 * Uploaded files, in an S3 bucket rather than the database.
 *
 * A PDF or a 3D model is megabytes; a row is not the place for it, and every
 * download through the API would be the API's bandwidth. The bucket is
 * public-read with unguessable keys and no listing, so a stored file is
 * simply a URL the browser opens, and the API only ever writes and deletes.
 *
 * The bucket is required: the rows have nowhere else to keep a file, so an
 * upload without one answers 503 naming the variables it needs, and
 * everything else keeps working.
 */
@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name)
  private readonly client: S3Client | null
  private readonly bucket: string | null
  private readonly publicBase: string | null

  constructor(config: ConfigService) {
    const bucket = config.get<string>('S3_BUCKET')?.trim() || null
    const region = config.get<string>('AWS_REGION')?.trim() || null
    const accessKeyId = config.get<string>('AWS_ACCESS_KEY_ID')?.trim() || null
    const secretAccessKey = config.get<string>('AWS_SECRET_ACCESS_KEY')?.trim() || null
    if (bucket && region && accessKeyId && secretAccessKey) {
      this.client = this.buildClient(region, accessKeyId, secretAccessKey)
      this.bucket = bucket
      this.publicBase = (config.get<string>('S3_PUBLIC_BASE_URL')?.trim() || `https://${bucket}.s3.${region}.amazonaws.com`).replace(/\/+$/, '')
      this.logger.log(`object storage: bucket ${bucket} in ${region}`)
    } else {
      this.client = null
      this.bucket = null
      this.publicBase = null
      // Said out loud either way: a deployment that forgot the variables should see it in the boot log, not in a full database.
      if (bucket || region || accessKeyId || secretAccessKey) {
        this.logger.warn('object storage: partly configured; S3_BUCKET, AWS_REGION, AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY are all needed. Files stay in the database.')
      } else {
        this.logger.warn('object storage: not configured; uploads will be refused until S3_BUCKET, AWS_REGION, AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY are set')
      }
    }
  }

  /** The SDK client. A method so a test can put a fake behind the same service. */
  protected buildClient(region: string, accessKeyId: string, secretAccessKey: string): S3Client {
    return new S3Client({ region, credentials: { accessKeyId, secretAccessKey } })
  }

  get configured(): boolean {
    return this.client !== null
  }

  /** `<kind>/<owner>/<uuid>.<ext>`: readable by folder, unguessable by file. */
  keyFor(kind: StorageKind, ownerId: string, extension: string): string {
    return `${kind}/${ownerId}/${randomUUID()}.${extension.replace(/^\.+/, '')}`
  }

  publicUrl(key: string): string {
    if (!this.publicBase) throw new Error('Object storage is not configured.')
    return `${this.publicBase}/${key}`
  }

  /**
   * Whether a URL points into our bucket. The model gateway will fetch any
   * image URL it is handed, so the only URLs the API forwards to it are ones
   * we wrote ourselves.
   */
  owns(url: string): boolean {
    return this.publicBase !== null && url.startsWith(`${this.publicBase}/`)
  }

  /**
   * Writes the object; throws when unconfigured or when the bucket refuses.
   *
   * `downloadAs` names the file a browser should save it under. It is set on
   * the object rather than on the request because the bucket is public and
   * anonymous reads may not override response headers — and without it a
   * browser asked to download a video simply plays it in a tab instead. It
   * does not affect a `<video>` or `<img>` that points at the same URL: a
   * disposition is honoured for a navigation, not for a subresource.
   */
  async put(key: string, body: Buffer, contentType: string, downloadAs?: string): Promise<StoredFile> {
    if (!this.client || !this.bucket) throw new Error('Object storage is not configured.')
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        // Keys never change, so a browser may keep a file for a year.
        CacheControl: 'public, max-age=31536000, immutable',
        ...(downloadAs ? { ContentDisposition: `attachment; filename="${downloadAs.replace(/[^A-Za-z0-9._-]/g, '-')}"` } : {}),
      }),
    )
    return { key, url: this.publicUrl(key), size: body.length }
  }

  /**
   * The upload path's policy in one place. No bucket is a 503 that names the
   * missing configuration; a bucket that refuses is a 502 with the cause in
   * the log — either way the upload fails plainly rather than half-saving a
   * row with nowhere to read its file from.
   */
  async store(kind: StorageKind, ownerId: string, body: Buffer, contentType: string, extension: string, downloadAs?: string): Promise<StoredFile> {
    if (!this.configured) {
      throw new ServiceUnavailableException('File storage is not configured on this server (S3_BUCKET and the AWS_* variables are missing).')
    }
    const key = this.keyFor(kind, ownerId, extension)
    try {
      return await this.put(key, body, contentType, downloadAs)
    } catch (cause) {
      this.logger.error(`store ${key}: ${cause instanceof Error ? cause.message : String(cause)}`)
      throw new BadGatewayException('The file could not be stored. Try again in a moment.')
    }
  }

  /** Best-effort: the row is already gone, and an orphaned object costs cents, not correctness. */
  async remove(key: string | null): Promise<void> {
    if (!key || !this.client || !this.bucket) return
    try {
      await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }))
    } catch (cause) {
      this.logger.warn(`remove ${key}: ${cause instanceof Error ? cause.message : String(cause)}`)
    }
  }
}
