import { Type } from 'class-transformer'
import { IsIn, IsInt, IsISO8601, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator'
import type { AiFeature, AiUsageGroupBy, AiUsageStatus } from '@venue/shared'
import { AI_FEATURES, AI_USAGE_STATUSES } from '@venue/shared'

const GROUPS: readonly AiUsageGroupBy[] = ['feature', 'model']

/**
 * A window of time. Both ends are optional — the service defaults to the last
 * thirty days — and ISO 8601, so a date alone or a full timestamp both work.
 */
export class RangeQueryDto {
  @IsOptional()
  @IsISO8601()
  from?: string

  @IsOptional()
  @IsISO8601()
  to?: string
}

export class DailyQueryDto extends RangeQueryDto {
  @IsOptional()
  @IsIn(GROUPS)
  groupBy?: AiUsageGroupBy
}

export class BreakdownQueryDto extends RangeQueryDto {
  @IsOptional()
  @IsIn(GROUPS)
  by?: AiUsageGroupBy
}

export class EventsQueryDto extends RangeQueryDto {
  /** Opaque, from the previous page's `nextCursor`. */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  @Matches(/^[A-Za-z0-9+/=_-]+$/)
  cursor?: string

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number

  @IsOptional()
  @IsIn(AI_FEATURES)
  feature?: AiFeature

  @IsOptional()
  @IsIn(AI_USAGE_STATUSES)
  status?: AiUsageStatus

  @IsOptional()
  @IsString()
  @MaxLength(120)
  model?: string
}
