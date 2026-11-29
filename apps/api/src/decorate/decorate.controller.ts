import { Body, Controller, Post, UseGuards } from '@nestjs/common'
import type { DecorateResponse } from '@venue/shared'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { CurrentUser } from '../common/current-user.decorator'
import type { RequestUser } from '../common/current-user.decorator'
import { SessionId } from '../common/session-id.decorator'
import { DecorateService } from './decorate.service'
import { DecorateRequestDto } from './decorate.dto'

/**
 * One call, nothing persisted but its receipt.
 *
 * The plan is applied client-side and lives on only as ordinary decor inside
 * the project's scene, so there is no row to create and nothing to list. The
 * guard is here because the call spends money — which is also why the answer
 * carries what it cost, filed under the caller, their project and their tab.
 */
@Controller('decorate')
@UseGuards(JwtAuthGuard)
export class DecorateController {
  constructor(private readonly decorate: DecorateService) {}

  @Post()
  plan(
    @CurrentUser() user: RequestUser,
    @SessionId() sessionId: string | null,
    @Body() dto: DecorateRequestDto,
  ): Promise<DecorateResponse> {
    return this.decorate.plan({ userId: user.id, sessionId, purpose: 'plan' }, dto)
  }
}
