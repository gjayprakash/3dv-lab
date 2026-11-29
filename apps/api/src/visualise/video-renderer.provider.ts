import { Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { MeshVideoRenderer } from './mesh-video-renderer'
import { ReplicateVideoRenderer } from './replicate-video-renderer'
import type { VideoRenderer } from './video-renderer'

/** Injection token for whichever video renderer the deployment chose. */
export const VIDEO_RENDERER = Symbol('VIDEO_RENDERER')

/**
 * Which one makes the walkthroughs, from `VISUALISE_VIDEO_RENDERER`.
 *
 * The same shape as the still renderer's switch, and for the same reasons:
 * chosen once at boot, said out loud in the log, and never silently swapped —
 * two video models cost different money and move the camera differently, and
 * a decorator who was shown one price should get the model they paid for.
 */
export function chooseVideoRenderer(config: ConfigService, mesh: MeshVideoRenderer, replicate: ReplicateVideoRenderer): VideoRenderer {
  const logger = new Logger('VideoRenderer')
  const chosen = config.get<string>('VISUALISE_VIDEO_RENDERER')?.trim().toLowerCase()
  const renderer: VideoRenderer = chosen === 'replicate' ? replicate : mesh
  if (chosen && chosen !== 'mesh' && chosen !== 'replicate') {
    logger.warn(`VISUALISE_VIDEO_RENDERER=${chosen} is not a renderer; using mesh`)
  }
  // Only the model is named here. What it can do comes from the gateway's
  // price list, which arrives a moment after this runs — so the rest is left
  // to `GET /visualise/videos/capabilities`, which is asked when it is true
  // rather than logged when it is not yet known.
  if (renderer.reason) logger.warn(`visualise video renderer ${renderer.name} is not configured: ${renderer.reason}`)
  else logger.log(`visualise films with ${renderer.name} (${renderer.model}); its capabilities are read from the provider's list`)
  return renderer
}
