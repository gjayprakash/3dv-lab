import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common'
import type { DecorPreset } from '@venue/shared'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { CurrentUser } from '../common/current-user.decorator'
import type { RequestUser } from '../common/current-user.decorator'
import { SessionId } from '../common/session-id.decorator'
import { PresetsService } from './presets.service'
import { GeneratePresetDto } from './presets.dto'

/**
 * The stylist's saved dressings, one library per user, filed under the mood
 * board each was designed from. Generating spends money; applying one later
 * is free, which is the point of saving them.
 */
@Controller('presets')
@UseGuards(JwtAuthGuard)
export class PresetsController {
  constructor(private readonly presets: PresetsService) {}

  @Get()
  list(
    @CurrentUser() user: RequestUser,
    @Query('moodBoardId', new ParseUUIDPipe({ optional: true })) moodBoardId?: string,
  ): Promise<DecorPreset[]> {
    return this.presets.list(user.id, moodBoardId)
  }

  @Post('generate')
  generate(
    @CurrentUser() user: RequestUser,
    @SessionId() sessionId: string | null,
    @Body() dto: GeneratePresetDto,
  ): Promise<DecorPreset> {
    return this.presets.generate(user.id, sessionId, dto)
  }

  @Delete(':id')
  remove(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<{ id: string }> {
    return this.presets.remove(user.id, id)
  }
}
