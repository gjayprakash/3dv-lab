import { Module } from '@nestjs/common'
import { MeshModule } from '../mesh/mesh.module'
import { DecorateController } from './decorate.controller'
import { DecorateService } from './decorate.service'

@Module({
  imports: [MeshModule],
  controllers: [DecorateController],
  providers: [DecorateService],
  // Presets are designed by the same stylist call, then kept.
  exports: [DecorateService],
})
export class DecorateModule {}
