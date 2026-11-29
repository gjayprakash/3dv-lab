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
import type { ProjectDetail, ProjectSummary, TourSemantics } from '@venue/shared'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { CurrentUser } from '../common/current-user.decorator'
import type { RequestUser } from '../common/current-user.decorator'
import { ProjectsService } from './projects.service'
import { CreateProjectDto, UpdateProjectDto } from './projects.dto'
import { TourSemanticsDto } from './tour/tour-semantics.dto'
import { TourSemanticsService } from './tour/tour-semantics.service'

/** Every route is owner-scoped; there is no unauthenticated project access. */
@Controller('projects')
@UseGuards(JwtAuthGuard)
export class ProjectsController {
  constructor(
    private readonly projects: ProjectsService,
    private readonly tour: TourSemanticsService,
  ) {}

  /**
   * What the rooms of this plan are called, and the order to walk them in.
   *
   * A POST because the plan goes up with the request — the server has the saved
   * scene, but the tour is of the room as it stands in the editor, which may be
   * ahead of it. Null means the model could not help and the browser should use
   * the answer it worked out for itself.
   */
  @Post(':id/tour-semantics')
  tourSemantics(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TourSemanticsDto,
  ): Promise<TourSemantics | null> {
    return this.tour.describe(user.id, id, {
      planHash: dto.planHash,
      rooms: dto.rooms.map((room) => ({
        id: room.id,
        centre: [room.centre[0] ?? 0, room.centre[1] ?? 0] as const,
        area: room.area,
        furniture: room.furniture,
      })),
      openings: dto.openings.map((opening) => ({
        id: opening.id,
        rooms: opening.rooms,
        at: [opening.at[0] ?? 0, opening.at[1] ?? 0] as const,
        width: opening.width,
        exterior: opening.exterior,
      })),
    })
  }

  @Get()
  list(@CurrentUser() user: RequestUser): Promise<ProjectSummary[]> {
    return this.projects.list(user.id)
  }

  @Post()
  create(
    @CurrentUser() user: RequestUser,
    @Body() dto: CreateProjectDto,
  ): Promise<ProjectDetail> {
    return this.projects.create(user.id, dto)
  }

  @Get(':id')
  findOne(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ProjectDetail> {
    return this.projects.findOne(user.id, id)
  }

  /** The Save button in the studio lands here. */
  @Patch(':id')
  update(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateProjectDto,
  ): Promise<ProjectDetail> {
    return this.projects.update(user.id, id, dto)
  }

  @Delete(':id')
  remove(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<{ id: string }> {
    return this.projects.remove(user.id, id)
  }
}
