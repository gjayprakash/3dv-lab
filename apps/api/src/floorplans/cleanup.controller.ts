import { Body, Controller, Post, UseGuards } from '@nestjs/common'
import type { CleanupResponse } from '@venue/shared'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { CurrentUser } from '../common/current-user.decorator'
import type { RequestUser } from '../common/current-user.decorator'
import { SessionId } from '../common/session-id.decorator'
import { CleanupService } from './cleanup.service'
import { CleanupRequestDto } from './cleanup.dto'

/**
 * One call, nothing persisted but its receipt.
 *
 * The verdicts are applied client-side and the cleaned plan is saved through
 * the ordinary create route, with the raw walls kept beside it. The guard is
 * here because the call spends money — which is also why the answer carries
 * what it cost, filed under the caller, their project and their tab.
 */
@Controller('floorplans')
@UseGuards(JwtAuthGuard)
export class CleanupController {
  constructor(private readonly cleanup: CleanupService) {}

  @Post('cleanup')
  clean(
    @CurrentUser() user: RequestUser,
    @SessionId() sessionId: string | null,
    @Body() dto: CleanupRequestDto,
  ): Promise<CleanupResponse> {
    return this.cleanup.clean({ userId: user.id, sessionId }, dto)
  }
}
