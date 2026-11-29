import {
  BadRequestException, Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, Res, StreamableFile, UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common'
import type { Response } from 'express'
import { FileInterceptor } from '@nestjs/platform-express'
import type {
  VideoCapabilities, VideoEstimate, VideoResolution, VisualisationDetail, VisualisationEstimate, VisualiseCanvasDetail, VisualiseCanvasSummary, VisualiseFolderSummary, VisualiseVideoSummary,
} from '@venue/shared'
import { VIDEO_RESOLUTIONS } from '@venue/shared'
import { VISUALISE_IMAGE_MAX_BYTES } from '@venue/shared'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { CurrentUser } from '../common/current-user.decorator'
import type { RequestUser } from '../common/current-user.decorator'
import type { UploadedPart } from './intake'
import type { SharedLink } from './share.service'
import { ShareService } from './share.service'
import { CreateCanvasBodyDto, CreateFolderDto, CreateRunDto, CreateVideoDto, RebriefVisualisationDto, ShareLookDto, UpdateCanvasDto, UpdateFolderDto } from './visualise.dto'
import { VisualiseVideoService } from './visualise-video.service'
import { VisualiseService } from './visualise.service'

/**
 * `/visualise/canvases` is the photo and everything remembered about it;
 * `/visualise/folders` groups those photos into one wedding's worth of
 * venues; `/visualise/:id` is one run — the thing the client polls while a
 * theme is being applied.
 *
 * Every literal route is declared before `:id`, or the router reads the word
 * as an id. That failure is worse than it sounds: `:id` carries a
 * `ParseUUIDPipe`, so a misplaced `GET /visualise/folders` answers 400 rather
 * than 404 and sends you looking in the wrong place entirely.
 */
@Controller('visualise')
@UseGuards(JwtAuthGuard)
export class VisualiseController {
  constructor(
    private readonly visualise: VisualiseService,
    private readonly videos: VisualiseVideoService,
    private readonly shares: ShareService,
  ) {}

  // ---- Folders ----

  /** This account's folders, in name order, with their venue counts. */
  @Get('folders')
  listFolders(@CurrentUser() user: RequestUser): Promise<VisualiseFolderSummary[]> {
    return this.visualise.listFolders(user.id)
  }

  /**
   * A named wedding, with an optional description and an optional `cover`
   * picture — multipart, because of that picture. `fields` counts the text
   * parts and so has to stay ahead of `CreateFolderDto`, or a field it does
   * not budget for is dropped rather than refused with a reason.
   */
  @Post('folders')
  @UseInterceptors(FileInterceptor('cover', { limits: { fileSize: VISUALISE_IMAGE_MAX_BYTES, files: 1, fields: 2 } }))
  createFolder(
    @CurrentUser() user: RequestUser,
    @UploadedFile() cover: UploadedPart | undefined,
    @Body() dto: CreateFolderDto,
  ): Promise<VisualiseFolderSummary> {
    return this.visualise.createFolder(user.id, dto, cover)
  }

  /**
   * The name, the description, the cover, or any of them: the same dialog
   * that created the wedding edits it, so this takes the same multipart body
   * as the create above. Whatever is absent is left as it was.
   */
  @Patch('folders/:id')
  @UseInterceptors(FileInterceptor('cover', { limits: { fileSize: VISUALISE_IMAGE_MAX_BYTES, files: 1, fields: 2 } }))
  updateFolder(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() cover: UploadedPart | undefined,
    @Body() dto: UpdateFolderDto,
  ): Promise<VisualiseFolderSummary> {
    return this.visualise.updateFolder(user.id, id, dto, cover)
  }

  /** Archives the folder. The venues inside are untouched and show as Unfiled. */
  @Delete('folders/:id')
  archiveFolder(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string): Promise<{ id: string }> {
    return this.visualise.archiveFolder(user.id, id)
  }

  // ---- Canvases ----

  /**
   * The venue photo as `venue`, with an optional `name` and `folderId` beside
   * it. Creates the canvas; nothing is generated yet.
   *
   * `fields` counts the text parts, so it has to stay ahead of what
   * `CreateCanvasBodyDto` accepts — at two, adding `folderId` would have been
   * silently rejected as an extra field rather than refused with a reason.
   */
  @Post('canvases')
  @UseInterceptors(FileInterceptor('venue', { limits: { fileSize: VISUALISE_IMAGE_MAX_BYTES, files: 1, fields: 4 } }))
  createCanvas(
    @CurrentUser() user: RequestUser,
    @UploadedFile() venue: UploadedPart | undefined,
    @Body() body: CreateCanvasBodyDto,
  ): Promise<VisualiseCanvasDetail> {
    if (!venue) throw new BadRequestException('A venue photo is required.')
    return this.visualise.createCanvas(user.id, venue, body)
  }

  @Get('canvases')
  listCanvases(@CurrentUser() user: RequestUser): Promise<VisualiseCanvasSummary[]> {
    return this.visualise.listCanvases(user.id)
  }

  @Get('canvases/:id')
  canvas(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string): Promise<VisualiseCanvasDetail> {
    return this.visualise.canvasDetail(user.id, id)
  }

  @Patch('canvases/:id')
  updateCanvas(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCanvasDto,
  ): Promise<VisualiseCanvasDetail> {
    return this.visualise.updateCanvas(user.id, id, dto)
  }

  /**
   * Hands this look out as a link anybody can open, and answers with it.
   *
   * Idempotent: sharing the same look twice returns the link it already has,
   * so tapping Share, thinking better of it and tapping again leaves one
   * live link rather than two.
   */
  @Post('canvases/:id/share')
  shareLook(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ShareLookDto,
  ): Promise<SharedLink> {
    return this.shares.shareLook(user.id, id, dto.outputId)
  }

  /**
   * Hands this walkthrough out as a link anybody can open.
   *
   * Idempotent in the same way as a look, and refused while the film is
   * still rendering: there is nothing to play yet.
   */
  @Post('videos/:videoId/share')
  shareVideo(
    @CurrentUser() user: RequestUser,
    @Param('videoId', ParseUUIDPipe) videoId: string,
  ): Promise<SharedLink> {
    return this.shares.shareVideo(user.id, videoId)
  }

  /** The one reference photo, as `reference`. Uploading it also makes it the canvas's source. */
  @Post('canvases/:id/reference')
  @UseInterceptors(FileInterceptor('reference', { limits: { fileSize: VISUALISE_IMAGE_MAX_BYTES, files: 1, fields: 1 } }))
  setReference(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() reference: UploadedPart | undefined,
  ): Promise<VisualiseCanvasDetail> {
    if (!reference) throw new BadRequestException('A reference photo is required.')
    return this.visualise.setReference(user.id, id, reference)
  }

  /**
   * A picture off this canvas, as a download rather than a page to look at:
   * the look named by `outputId`, else the cleaned room, else the upload.
   */
  @Get('canvases/:id/file')
  async file(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('outputId') outputId: string | undefined,
    @Query('name') name: string | undefined,
  ): Promise<StreamableFile> {
    const file = await this.visualise.file(user.id, id, outputId, name)
    return new StreamableFile(file.body, { type: 'image/jpeg', disposition: `attachment; filename="${file.filename}"` })
  }

  /** Strips the existing decoration from the photo: a job, polled through the canvas. */
  @Post('canvases/:id/clean')
  clean(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string): Promise<VisualiseCanvasDetail> {
    return this.visualise.clean(user.id, id)
  }

  @Delete('canvases/:id')
  archiveCanvas(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string): Promise<{ id: string }> {
    return this.visualise.archiveCanvas(user.id, id)
  }

  /** Applies a theme — or, without one, the canvas's reference photo — to the canvas: a new run, queued for the worker. */
  @Post('canvases/:id/runs')
  createRun(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateRunDto,
  ): Promise<VisualisationDetail> {
    return this.visualise.createRun(user.id, id, dto)
  }

  // ---- Walkthrough videos ----

  /** What the configured model can film, and why it cannot when it cannot. */
  @Get('videos/capabilities')
  videoCapabilities(): VideoCapabilities {
    return this.videos.capabilities()
  }

  /** What one costs, and what it costs if it has to be filmed twice. */
  @Get('videos/estimate')
  videoEstimate(
    @Query('durationSeconds') durationSeconds?: string,
    @Query('resolution') resolution?: string,
    @Query('audio') audio?: string,
  ): VideoEstimate {
    const caps = this.videos.capabilities()
    const seconds = Number(durationSeconds)
    const chosen = VIDEO_RESOLUTIONS.find((entry) => entry === resolution) ?? caps.resolutions[0] ?? ('720p' as VideoResolution)
    return this.videos.estimate({
      durationSeconds: Number.isInteger(seconds) && seconds > 0 ? seconds : (caps.durations[0] ?? 5),
      resolution: chosen,
      aspect: caps.aspects[0] ?? '16:9',
      audio: audio === 'true',
    })
  }

  @Get('videos/:videoId')
  video(@CurrentUser() user: RequestUser, @Param('videoId', ParseUUIDPipe) videoId: string): Promise<VisualiseVideoSummary> {
    return this.videos.detail(user.id, videoId)
  }

  /**
   * The film, as a download.
   *
   * A redirect rather than a stream: the file is tens of megabytes and the
   * bucket can serve it. The target says `attachment`, which is what makes a
   * browser save it rather than play it in a tab.
   */
  @Get('videos/:videoId/file')
  async videoFile(
    @CurrentUser() user: RequestUser,
    @Param('videoId', ParseUUIDPipe) videoId: string,
    @Res() response: Response,
  ): Promise<void> {
    const file = await this.videos.file(user.id, videoId)
    response.redirect(302, file.url)
  }

  @Delete('videos/:videoId')
  archiveVideo(@CurrentUser() user: RequestUser, @Param('videoId', ParseUUIDPipe) videoId: string): Promise<{ id: string }> {
    return this.videos.archive(user.id, videoId)
  }

  /** The undo behind the toast a deletion shows. */
  @Post('videos/:videoId/restore')
  restoreVideo(@CurrentUser() user: RequestUser, @Param('videoId', ParseUUIDPipe) videoId: string): Promise<VisualiseVideoSummary> {
    return this.videos.restore(user.id, videoId)
  }

  @Post('canvases/:id/videos')
  createVideo(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateVideoDto,
  ): Promise<VisualiseVideoSummary> {
    return this.videos.create(user.id, id, dto)
  }

  @Get('canvases/:id/videos')
  canvasVideos(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string): Promise<VisualiseVideoSummary[]> {
    return this.videos.listForCanvas(user.id, id)
  }

  // ---- Runs ----

  @Get('estimate')
  estimate(@Query('count') count?: string): VisualisationEstimate {
    const parsed = count === undefined ? undefined : Number(count)
    return this.visualise.estimate(parsed !== undefined && Number.isInteger(parsed) ? parsed : undefined)
  }

  @Get(':id')
  detail(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string): Promise<VisualisationDetail> {
    return this.visualise.detail(user.id, id)
  }

  @Post(':id/regenerate')
  regenerate(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string): Promise<VisualisationDetail> {
    return this.visualise.regenerate(user.id, id)
  }

  /** One look rendered once more, stricter; the better attempt stays. */
  @Post(':id/outputs/:outputId/retry')
  retryOutput(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('outputId', ParseUUIDPipe) outputId: string,
  ): Promise<VisualisationDetail> {
    return this.visualise.retryOutput(user.id, id, outputId)
  }

  @Post(':id/rebrief')
  rebrief(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RebriefVisualisationDto,
  ): Promise<VisualisationDetail> {
    return this.visualise.rebrief(user.id, id, dto)
  }
}
