import { BadRequestException, Body, Controller, Delete, Get, Param, Patch, Post, Query, UploadedFiles, UseGuards, UseInterceptors } from '@nestjs/common'
import { FileFieldsInterceptor } from '@nestjs/platform-express'
import type { DecorDefinition, DecorUsage } from '@venue/shared'
import { DECOR_MODEL_MAX_BYTES } from '@venue/shared'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { CurrentUser } from '../common/current-user.decorator'
import type { RequestUser } from '../common/current-user.decorator'
import { DecorUploadBodyDto, DeleteDecorQueryDto, ListDecorQueryDto, UpdateDecorDto, metaFrom } from './decor.dto'
import { DecorService, type UploadedPart } from './decor.service'

type UploadedParts = Partial<Record<'model' | 'thumbnail', UploadedPart[]>>

/**
 * The catalogue a signed-in user may place from: the defaults plus their own,
 * and the routes that let them add to it. Uploads are the one multipart
 * request in the API — a model is megabytes, and base64 in JSON would be a
 * third bigger and held twice in memory.
 */
@Controller('decor')
@UseGuards(JwtAuthGuard)
export class DecorController {
  constructor(private readonly decor: DecorService) {}

  /** A `.glb` as `model`, an optional image as `thumbnail`, the metadata as one JSON string in `meta`. */
  @Post()
  @UseInterceptors(
    FileFieldsInterceptor([{ name: 'model', maxCount: 1 }, { name: 'thumbnail', maxCount: 1 }], {
      limits: { fileSize: DECOR_MODEL_MAX_BYTES, files: 2, fields: 4 },
    }),
  )
  async create(
    @CurrentUser() user: RequestUser,
    @UploadedFiles() files: UploadedParts,
    @Body() body: DecorUploadBodyDto,
  ): Promise<DecorDefinition> {
    const model = files.model?.[0]
    if (!model) throw new BadRequestException('A .glb model is required.')
    const meta = await metaFrom(body.meta)
    return this.decor.create(user.id, meta, model, files.thumbnail?.[0])
  }

  @Patch(':id')
  update(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: UpdateDecorDto): Promise<DecorDefinition> {
    return this.decor.update(user.id, id, dto)
  }

  /**
   * Archives; the model stays in the bucket for the scenes that placed it.
   * With `?permanent=true`, removes an already archived item and its files,
   * which the service allows only while no project of the caller's places it.
   */
  @Delete(':id')
  remove(@CurrentUser() user: RequestUser, @Param('id') id: string, @Query() query: DeleteDecorQueryDto): Promise<{ id: string }> {
    return query.permanent ? this.decor.destroy(user.id, id) : this.decor.archive(user.id, id)
  }

  @Post(':id/restore')
  restore(@CurrentUser() user: RequestUser, @Param('id') id: string): Promise<DecorDefinition> {
    return this.decor.restore(user.id, id)
  }

  @Get()
  list(@CurrentUser() user: RequestUser, @Query() query: ListDecorQueryDto): Promise<DecorDefinition[]> {
    return this.decor.list(user.id, query.includeArchived === true)
  }

  /** Which of the caller's projects have placed the item; what the delete confirmation shows. */
  @Get(':id/usage')
  usage(@CurrentUser() user: RequestUser, @Param('id') id: string): Promise<DecorUsage> {
    return this.decor.usage(user.id, id)
  }

  /** Archived items included: an old scene resolves its pieces here. Ids are slugs or UUIDs, so no UUID pipe. */
  @Get(':id')
  findOne(@CurrentUser() user: RequestUser, @Param('id') id: string): Promise<DecorDefinition> {
    return this.decor.findOne(user.id, id)
  }
}
