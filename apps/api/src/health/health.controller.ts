import { Controller, Get } from '@nestjs/common'

/**
 * For the host's health check: the process is up and routing.
 *
 * Unauthenticated and deliberately tiny — it says nothing about the database
 * or the model gateway, because a check that fails when the stylist is down
 * would take the whole site with it.
 */
@Controller('health')
export class HealthController {
  @Get()
  check(): { readonly ok: true } {
    return { ok: true }
  }
}
