import { Module } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { MeshModule } from '../mesh/mesh.module'
import { BriefWriter } from './brief'
import { IMAGE_RENDERER, chooseRenderer } from './image-renderer.provider'
import { MeshImageRenderer } from './mesh-image-renderer'
import { ReplicateImageRenderer } from './replicate-image-renderer'
import { MeshVideoRenderer } from './mesh-video-renderer'
import { ReplicateVideoRenderer } from './replicate-video-renderer'
import { LookJudge } from './still-check'
import { VideoChecker } from './video-check'
import { VIDEO_RENDERER, chooseVideoRenderer } from './video-renderer.provider'
import { VisualiseVideoService } from './visualise-video.service'
import { VisualiseVideoWorkerService } from './visualise-video-worker.service'
import { VisualiseWorkerService } from './visualise-worker.service'
import { VisualiseController } from './visualise.controller'
import { ShareController } from './share.controller'
import { ShareService } from './share.service'
import { VisualiseService } from './visualise.service'

/**
 * Dressing a venue photo: the endpoints, the two-stage worker, the stylist
 * that writes the brief, whichever image renderer the deployment chose — and
 * the walkthrough films, which have a worker of their own because their
 * stages, their timings and their resume-after-restart are nothing like a
 * still render's.
 *
 * Both renderers are built so the chooser can say at boot why the one that
 * was asked for is not configured; only the chosen one is ever called.
 */
@Module({
  imports: [MeshModule],
  controllers: [VisualiseController, ShareController],
  providers: [
    VisualiseService,
    ShareService,
    VisualiseWorkerService,
    BriefWriter,
    MeshImageRenderer,
    ReplicateImageRenderer,
    { provide: IMAGE_RENDERER, useFactory: chooseRenderer, inject: [ConfigService, MeshImageRenderer, ReplicateImageRenderer] },
    VisualiseVideoService,
    VisualiseVideoWorkerService,
    VideoChecker,
    LookJudge,
    MeshVideoRenderer,
    ReplicateVideoRenderer,
    { provide: VIDEO_RENDERER, useFactory: chooseVideoRenderer, inject: [ConfigService, MeshVideoRenderer, ReplicateVideoRenderer] },
  ],
})
export class VisualiseModule {}
