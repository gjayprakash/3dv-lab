import { Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { MeshImageRenderer } from './mesh-image-renderer'
import type { ImageRenderer } from './renderer'
import { ReplicateImageRenderer } from './replicate-image-renderer'

/** Injection token for whichever renderer the deployment chose. */
export const IMAGE_RENDERER = Symbol('IMAGE_RENDERER')

/**
 * Which renderer this deployment uses, from `VISUALISE_RENDERER`.
 *
 * Chosen once at boot and said so in the log, including *why* an unconfigured
 * one is unconfigured — a render that fails at run time on a missing key is a
 * bill for a user's patience. Unlike the matte's remover there is no fallback
 * between the two: they are different models with different looks, and
 * silently switching would hand a decorator a different picture than the one
 * they were shown the price for.
 */
export function chooseRenderer(config: ConfigService, mesh: MeshImageRenderer, replicate: ReplicateImageRenderer): ImageRenderer {
  const logger = new Logger('ImageRenderer')
  const chosen = config.get<string>('VISUALISE_RENDERER')?.trim().toLowerCase()
  const renderer: ImageRenderer = chosen === 'replicate' ? replicate : mesh
  if (chosen && chosen !== 'mesh' && chosen !== 'replicate') {
    logger.warn(`VISUALISE_RENDERER=${chosen} is not a renderer; using mesh`)
  }
  if (renderer.configured) logger.log(`visualise renders with ${renderer.name} (${renderer.model})`)
  else logger.warn(`visualise renderer ${renderer.name} is not configured: ${renderer.reason}`)
  return renderer
}
