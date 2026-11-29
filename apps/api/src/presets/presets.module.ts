import { Module } from '@nestjs/common'
import { DecorateModule } from '../decorate/decorate.module'
import { PresetsController } from './presets.controller'
import { PresetsService } from './presets.service'

@Module({
  imports: [DecorateModule],
  controllers: [PresetsController],
  providers: [PresetsService],
})
export class PresetsModule {}
