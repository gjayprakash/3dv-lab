import { dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import sharp from 'sharp'

/** The cutout's long edge. Big enough to judge an object by, small enough to put in a grid. */
const CUTOUT_EDGE = 1024
/** A hosted matte that has not answered by now is not going to. */
const REMOTE_TIMEOUT_MS = 90_000
const REMOTE_POLL_MS = 1500

export interface Cutout {
  readonly png: Buffer
  readonly width: number
  readonly height: number
  /** True when a paid remote model did the work, so the caller can record the cost. */
  readonly remote: boolean
}

/**
 * Taking the background off a cropped object.
 *
 * Two implementations because the tradeoff is real and belongs to whoever is
 * running this. The local one costs nothing per image and is good on solid
 * subjects; a hosted matting model is markedly better on thin and translucent
 * things — a chair's spindles, a glass vase, the gaps in a floral arch — and
 * charges per image. Chosen by `BACKGROUND_REMOVER`, so switching is a
 * redeploy rather than a rewrite.
 */
@Injectable()
export class BackgroundRemover {
  private readonly logger = new Logger(BackgroundRemover.name)
  private readonly mode: 'local' | 'replicate'
  private readonly replicateToken: string | null
  private readonly replicateVersion: string

  constructor(config: ConfigService) {
    const chosen = config.get<string>('BACKGROUND_REMOVER')?.trim().toLowerCase()
    this.replicateToken = config.get<string>('REPLICATE_API_TOKEN')?.trim() || null
    this.replicateVersion = config.get<string>('REPLICATE_MATTE_MODEL')?.trim() || DEFAULT_REPLICATE_MODEL
    if (chosen === 'replicate' && !this.replicateToken) {
      // Falling back rather than failing: a scan with rougher edges is worth
      // more than a scan that does not run.
      this.logger.warn('BACKGROUND_REMOVER=replicate but REPLICATE_API_TOKEN is missing; using the local remover')
      this.mode = 'local'
    } else {
      this.mode = chosen === 'replicate' ? 'replicate' : 'local'
    }
  }

  get remote(): boolean {
    return this.mode === 'replicate'
  }

  /**
   * A crop in, a trimmed transparent PNG out.
   *
   * Trimmed after matting, not before: the crop was padded so the remover had
   * background to key against, and once the background is gone that padding
   * is empty pixels the grid would render as dead space.
   */
  async cut(crop: Buffer): Promise<Cutout> {
    const matted = this.mode === 'replicate' ? await this.viaReplicate(crop) : await this.viaLocal(crop)
    const finished = await sharp(matted)
      .trim({ threshold: 0 })
      .resize({ width: CUTOUT_EDGE, height: CUTOUT_EDGE, fit: 'inside', withoutEnlargement: true })
      .png({ compressionLevel: 9 })
      .toBuffer({ resolveWithObject: true })
    return { png: finished.data, width: finished.info.width, height: finished.info.height, remote: this.mode === 'replicate' }
  }

  /** In-process, no per-image cost. Imported where it is used: it loads a model the moment it is required. */
  private async viaLocal(crop: Buffer): Promise<Buffer> {
    const { removeBackground } = await import('@imgly/background-removal-node')
    const blob = await removeBackground(new Blob([new Uint8Array(crop)], { type: 'image/png' }), {
      publicPath: localModelPath(),
      output: { format: 'image/png' },
    })
    return Buffer.from(await blob.arrayBuffer())
  }

  /**
   * A hosted matting model, over its plain HTTP API.
   *
   * Called with `fetch` rather than the vendor's SDK: this is two requests and
   * a poll, and a dependency whose only job is to wrap two requests is a
   * dependency to keep updated for nothing.
   */
  private async viaReplicate(crop: Buffer): Promise<Buffer> {
    const token = this.replicateToken
    if (!token) throw new Error('REPLICATE_API_TOKEN is missing.')
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }

    const created = await fetch('https://api.replicate.com/v1/predictions', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        version: this.replicateVersion,
        input: { image: `data:image/png;base64,${crop.toString('base64')}` },
      }),
    })
    if (!created.ok) throw new Error(`Replicate refused the matte (${created.status}): ${(await created.text()).slice(0, 200)}`)

    let prediction = (await created.json()) as ReplicatePrediction
    const deadline = Date.now() + REMOTE_TIMEOUT_MS
    while (prediction.status === 'starting' || prediction.status === 'processing') {
      if (Date.now() > deadline) throw new Error('The matting model did not answer in time.')
      await new Promise((resolve) => setTimeout(resolve, REMOTE_POLL_MS))
      const polled = await fetch(`https://api.replicate.com/v1/predictions/${prediction.id}`, { headers })
      if (!polled.ok) throw new Error(`Replicate stopped answering (${polled.status}).`)
      prediction = (await polled.json()) as ReplicatePrediction
    }
    if (prediction.status !== 'succeeded') throw new Error(`The matting model failed: ${prediction.error ?? prediction.status}`)

    const url = Array.isArray(prediction.output) ? prediction.output[0] : prediction.output
    if (typeof url !== 'string') throw new Error('The matting model returned no image.')
    const image = await fetch(url)
    if (!image.ok) throw new Error(`The matted image could not be fetched (${image.status}).`)
    return Buffer.from(await image.arrayBuffer())
  }
}

/**
 * Where the local remover's wasm and model files actually sit.
 *
 * Left to itself the library looks for them under `process.cwd()`, which is
 * whichever directory the API was started from; npm hoists the package to the
 * workspace root, so that guess misses and every cutout fails on a missing
 * `resources.json`. Asking the resolver where the package itself was loaded
 * from gives the same answer from any working directory.
 */
let modelPath: string | null = null
function localModelPath(): string {
  modelPath ??= `${pathToFileURL(dirname(require.resolve('@imgly/background-removal-node'))).href}/`
  return modelPath
}

/** BiRefNet: the best general matte on thin and translucent subjects at the time of writing. */
const DEFAULT_REPLICATE_MODEL = 'f74986db0355b58403ed20963af156525e2891ea3c2d499bfbfb2a28cd87c5d7'

interface ReplicatePrediction {
  readonly id: string
  readonly status: 'starting' | 'processing' | 'succeeded' | 'failed' | 'canceled'
  readonly output?: string | string[]
  readonly error?: string
}
