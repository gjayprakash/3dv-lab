import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common'
import type {
  MoodBoardDetail,
  MoodBoardObjectSummary,
  MoodBoardScanDetail,
  MoodBoardScanSummary,
  MoodBoardSummary,
} from '@venue/shared'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { CurrentUser } from '../common/current-user.decorator'
import type { RequestUser } from '../common/current-user.decorator'
import { MoodBoardsService } from './moodboards.service'
import { ScansService } from './scan/scans.service'
import { CreateMoodBoardDto, RenameMoodBoardDto } from './moodboards.dto'

@Controller('moodboards')
@UseGuards(JwtAuthGuard)
export class MoodBoardsController {
  constructor(
    private readonly moodBoards: MoodBoardsService,
    private readonly scans: ScansService,
  ) {}

  /** Summaries only — thumbnails, not the full raster. */
  @Get()
  list(@CurrentUser() user: RequestUser): Promise<MoodBoardSummary[]> {
    return this.moodBoards.list(user.id)
  }

  @Post()
  async create(
    @CurrentUser() user: RequestUser,
    @Body() dto: CreateMoodBoardDto,
  ): Promise<MoodBoardDetail> {
    const board = await this.moodBoards.create(user.id, dto)
    // Scanned the moment it lands, without making the upload wait on it: the
    // pass takes tens of seconds and the user has a board to look at now.
    void this.scans.startQuietly(user.id, board.id)
    return board
  }

  /** Queues a pass over the board's pages. 409 while one is already running. */
  @Post(':id/scan')
  startScan(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<MoodBoardScanSummary> {
    return this.scans.start(user.id, id)
  }

  /** The latest pass and what it found; the detail page polls this while it runs. */
  @Get(':id/scan')
  scan(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<MoodBoardScanDetail | null> {
    return this.scans.latest(user.id, id)
  }

  /** Every candidate found on this board, across passes. */
  @Get(':id/objects')
  objects(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<MoodBoardObjectSummary[]> {
    return this.scans.objects(user.id, id)
  }

  @Delete(':id/objects/:objectId')
  removeObject(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('objectId', ParseUUIDPipe) objectId: string,
  ): Promise<{ id: string }> {
    return this.scans.removeObject(user.id, id, objectId)
  }

  /** Includes the full preview; used when a studio applies a board. */
  @Get(':id')
  findOne(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<MoodBoardDetail> {
    return this.moodBoards.findOne(user.id, id)
  }

  @Patch(':id')
  rename(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RenameMoodBoardDto,
  ): Promise<MoodBoardSummary> {
    return this.moodBoards.rename(user.id, id, dto)
  }

  @Delete(':id')
  remove(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<{ id: string }> {
    return this.moodBoards.remove(user.id, id)
  }
}
