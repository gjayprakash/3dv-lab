import { Module } from '@nestjs/common'
import { ConfigModule } from '@nestjs/config'
import { ScheduleModule } from '@nestjs/schedule'
import { PrismaModule } from './prisma/prisma.module'
import { StorageModule } from './storage/storage.module'
import { AuthModule } from './auth/auth.module'
import { ProjectsModule } from './projects/projects.module'
import { MoodBoardsModule } from './moodboards/moodboards.module'
import { FloorPlansModule } from './floorplans/floorplans.module'
import { DecorateModule } from './decorate/decorate.module'
import { PresetsModule } from './presets/presets.module'
import { AiUsageModule } from './ai-usage/ai-usage.module'
import { DecorModule } from './decor/decor.module'
import { VisualiseModule } from './visualise/visualise.module'
import { HealthController } from './health/health.controller'

@Module({
  imports: [
    // Loaded once, globally, so ConfigService is injectable everywhere without
    // each feature module re-importing it.
    ConfigModule.forRoot({ isGlobal: true, envFilePath: ['.env'] }),
    // Timers for the usage jobs: settling estimates against Mesh, closing
    // rows a crash left open, the nightly reconciliation.
    ScheduleModule.forRoot(),
    PrismaModule,
    StorageModule,
    AuthModule,
    ProjectsModule,
    MoodBoardsModule,
    FloorPlansModule,
    DecorateModule,
    PresetsModule,
    AiUsageModule,
    DecorModule,
    VisualiseModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
