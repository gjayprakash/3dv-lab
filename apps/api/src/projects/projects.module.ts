import { Module } from '@nestjs/common'
import { MeshModule } from '../mesh/mesh.module'
import { ProjectsController } from './projects.controller'
import { ProjectsService } from './projects.service'
import { TourSemanticsService } from './tour/tour-semantics.service'

@Module({
  imports: [MeshModule],
  controllers: [ProjectsController],
  providers: [ProjectsService, TourSemanticsService],
})
export class ProjectsModule {}
