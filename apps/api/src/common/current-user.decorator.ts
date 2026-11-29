import { createParamDecorator } from '@nestjs/common'
import type { ExecutionContext } from '@nestjs/common'
import type { Request } from 'express'

/** The authenticated principal attached to the request by `JwtStrategy`. */
export interface RequestUser {
  readonly id: string
  readonly email: string
}

/**
 * Injects the authenticated user into a handler.
 *
 * Reading `request.user` directly in every controller would spread the shape of
 * the JWT payload across the codebase; this keeps it in one place.
 */
export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): RequestUser => {
    const request = context.switchToHttp().getRequest<Request & { user: RequestUser }>()
    return request.user
  },
)
