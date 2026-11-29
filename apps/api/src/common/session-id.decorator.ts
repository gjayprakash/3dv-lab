import { createParamDecorator } from '@nestjs/common'
import type { ExecutionContext } from '@nestjs/common'
import type { Request } from 'express'

/** What the client mints once per tab: a UUID, or anything of that shape. */
const SESSION_ID = /^[A-Za-z0-9-]{1,64}$/

/**
 * The browser tab's id from `X-Session-Id`, or null.
 *
 * It is a label the client chose for itself, so it is only ever used to group
 * this user's own usage rows and is checked for shape rather than trusted:
 * anything but a short token of letters, digits and dashes is treated as
 * absent, never as an error the request should fail on.
 */
export const SessionId = createParamDecorator((_data: unknown, context: ExecutionContext): string | null => {
  const header = context.switchToHttp().getRequest<Request>().header('x-session-id')
  return header && SESSION_ID.test(header) ? header : null
})
