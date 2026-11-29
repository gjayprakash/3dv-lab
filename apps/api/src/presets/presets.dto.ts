import { IsOptional, IsString, IsUUID, MaxLength } from 'class-validator'
import { DecorateRequestDto } from '../decorate/decorate.dto'

/**
 * A decorate request plus the board the dressing is designed from. The same
 * brief, layout and density the studio would send for a one-off plan; the
 * difference is that the answer is kept.
 */
export class GeneratePresetDto extends DecorateRequestDto {
  @IsUUID()
  moodBoardId!: string

  /** Optional; the plan's own style name otherwise. */
  @IsOptional()
  @IsString()
  @MaxLength(60)
  name?: string
}
