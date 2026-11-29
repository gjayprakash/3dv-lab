import { BadRequestException, Controller, Get, Param, ParseUUIDPipe, Query, Res, UseGuards } from '@nestjs/common'
import type {
  AiUsageBreakdownRow,
  AiUsageDailyPoint,
  AiUsageEventPage,
  AiUsageEventSummary,
  AiUsageProjectRow,
  AiUsageSessionSummary,
  AiUsageSummary,
} from '@venue/shared'
import type { Response } from 'express'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { CurrentUser } from '../common/current-user.decorator'
import type { RequestUser } from '../common/current-user.decorator'
import { BreakdownQueryDto, DailyQueryDto, EventsQueryDto, RangeQueryDto } from './ai-usage.dto'
import { AiUsageService } from './ai-usage.service'

const SESSION_ID = /^[A-Za-z0-9-]{1,64}$/

/** Every route is the caller's own usage; there is no view across users. */
@Controller('ai-usage')
@UseGuards(JwtAuthGuard)
export class AiUsageController {
  constructor(private readonly usage: AiUsageService) {}

  @Get('summary')
  summary(@CurrentUser() user: RequestUser, @Query() query: RangeQueryDto): Promise<AiUsageSummary> {
    return this.usage.summary(user.id, AiUsageService.range(query.from, query.to))
  }

  @Get('daily')
  daily(@CurrentUser() user: RequestUser, @Query() query: DailyQueryDto): Promise<AiUsageDailyPoint[]> {
    return this.usage.daily(user.id, AiUsageService.range(query.from, query.to), query.groupBy ?? 'feature')
  }

  @Get('breakdown')
  breakdown(@CurrentUser() user: RequestUser, @Query() query: BreakdownQueryDto): Promise<AiUsageBreakdownRow[]> {
    return this.usage.breakdown(user.id, AiUsageService.range(query.from, query.to), query.by ?? 'feature')
  }

  @Get('projects')
  projects(@CurrentUser() user: RequestUser, @Query() query: RangeQueryDto): Promise<AiUsageProjectRow[]> {
    return this.usage.projects(user.id, AiUsageService.range(query.from, query.to))
  }

  @Get('events')
  events(@CurrentUser() user: RequestUser, @Query() query: EventsQueryDto): Promise<AiUsageEventPage> {
    return this.usage.events(user.id, query)
  }

  /** Before `events/:id`, or the word would be parsed as an id. */
  @Get('export.csv')
  export(@CurrentUser() user: RequestUser, @Query() query: RangeQueryDto, @Res() res: Response): Promise<void> {
    return this.usage.exportCsv(user.id, AiUsageService.range(query.from, query.to), res)
  }

  @Get('events/:id')
  event(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string): Promise<AiUsageEventSummary> {
    return this.usage.event(user.id, id)
  }

  @Get('session/:sessionId')
  session(@CurrentUser() user: RequestUser, @Param('sessionId') sessionId: string): Promise<AiUsageSessionSummary> {
    if (!SESSION_ID.test(sessionId)) throw new BadRequestException('Invalid session id.')
    return this.usage.session(user.id, sessionId)
  }
}
