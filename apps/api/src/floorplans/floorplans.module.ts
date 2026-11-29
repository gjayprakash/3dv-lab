import { Module } from '@nestjs/common'
import { MeshModule } from '../mesh/mesh.module'
import { CleanupController } from './cleanup.controller'
import { CleanupService } from './cleanup.service'
import { FloorPlansController } from './floorplans.controller'
import { FloorPlansService } from './floorplans.service'

@Module({
  imports: [MeshModule],
  controllers: [FloorPlansController, CleanupController],
  providers: [FloorPlansService, CleanupService],
})
export class FloorPlansModule {}
