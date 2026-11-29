import { Module } from '@nestjs/common'
import { AiUsageController } from './ai-usage.controller'
import { AiUsageService } from './ai-usage.service'

/** Reads only. Rows are written by the meter in `MeshModule`; nothing here can create one. */
@Module({
  controllers: [AiUsageController],
  providers: [AiUsageService],
})
export class AiUsageModule {}
