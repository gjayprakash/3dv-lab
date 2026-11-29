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
import type { FloorPlanDetail, FloorPlanSummary } from '@venue/shared'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { CurrentUser } from '../common/current-user.decorator'
import type { RequestUser } from '../common/current-user.decorator'
import { FloorPlansService } from './floorplans.service'
import { CreateFloorPlanDto, RenameFloorPlanDto, RevertCleanupDto } from './floorplans.dto'

@Controller('floorplans')
@UseGuards(JwtAuthGuard)
export class FloorPlansController {
  constructor(private readonly floorPlans: FloorPlansService) {}

  /** Summaries only — thumbnails and counts, not the geometry. */
  @Get()
  list(@CurrentUser() user: RequestUser): Promise<FloorPlanSummary[]> {
    return this.floorPlans.list(user.id)
  }

  @Post()
  create(
    @CurrentUser() user: RequestUser,
    @Body() dto: CreateFloorPlanDto,
  ): Promise<FloorPlanDetail> {
    return this.floorPlans.create(user.id, dto)
  }

  /** Includes the wall paths; used when a studio loads a plan. */
  @Get(':id')
  findOne(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<FloorPlanDetail> {
    return this.floorPlans.findOne(user.id, id)
  }

  @Patch(':id')
  rename(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RenameFloorPlanDto,
  ): Promise<FloorPlanSummary> {
    return this.floorPlans.rename(user.id, id, dto)
  }

  /** Puts the parser's own walls back on a plan the model cleaned. */
  @Patch(':id/revert-cleanup')
  revertCleanup(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RevertCleanupDto,
  ): Promise<FloorPlanDetail> {
    return this.floorPlans.revertCleanup(user.id, id, dto)
  }

  @Delete(':id')
  remove(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<{ id: string }> {
    return this.floorPlans.remove(user.id, id)
  }
}
