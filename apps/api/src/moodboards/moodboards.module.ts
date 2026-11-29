import { Module } from '@nestjs/common'
import { MeshModule } from '../mesh/mesh.module'
import { MoodBoardsController } from './moodboards.controller'
import { MoodBoardsService } from './moodboards.service'
import { MoodBoardScanService } from './scan/moodboard-scan.service'
import { PageRenderer } from './scan/page-renderer'
import { ScanDetector } from './scan/scan-detector'
import { ScansService } from './scan/scans.service'

/**
 * Mood boards, and the scanner that reads the objects off them.
 *
 * The scanner lives here rather than in its own module because it has no life
 * apart from a board: it is started by an upload, scoped by a board's owner,
 * and its results hang off the board's detail page.
 */
@Module({
  imports: [MeshModule],
  controllers: [MoodBoardsController],
  providers: [MoodBoardsService, ScansService, MoodBoardScanService, PageRenderer, ScanDetector],
})
export class MoodBoardsModule {}
