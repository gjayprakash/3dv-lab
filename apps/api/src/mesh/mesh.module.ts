import { Module } from '@nestjs/common'
import { AiUsageEnricherService } from './ai-usage-enricher.service'
import { AiUsageMaintenanceService } from './ai-usage-maintenance.service'
import { AiUsageRecorder } from './ai-usage-recorder.service'
import { MeshPricingService } from './mesh-pricing.service'
import { MeshUsageClient } from './mesh-usage.client'
import { MeshService } from './mesh.service'

/**
 * The gateway and its meter. Only `MeshService` leaves the module: the
 * recorder, the price list and the background jobs exist to make its
 * `complete()` honest, and nothing else should be able to write a usage row.
 */
@Module({
  providers: [MeshService, MeshUsageClient, MeshPricingService, AiUsageRecorder, AiUsageEnricherService, AiUsageMaintenanceService],
  exports: [MeshService],
})
export class MeshModule {}
