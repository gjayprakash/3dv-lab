import { Injectable, UnauthorizedException } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { PassportStrategy } from '@nestjs/passport'
import { ExtractJwt, Strategy } from 'passport-jwt'
import type { Request } from 'express'
import type { RequestUser } from '../common/current-user.decorator'

/** Name of the httpOnly cookie carrying the session token. */
export const AUTH_COOKIE = 'venue_session'

export interface JwtPayload {
  /** User id. */
  readonly sub: string
  readonly email: string
}

/**
 * Reads the session token from an httpOnly cookie.
 *
 * A cookie rather than `localStorage` so the token is not reachable from
 * JavaScript, which removes the most common way a token leaks. The Bearer
 * header is still accepted as a fallback, which keeps the API usable from curl
 * and tests without a cookie jar.
 */
function extractToken(request: Request): string | null {
  const cookies = request.cookies as Record<string, string> | undefined
  return cookies?.[AUTH_COOKIE] ?? null
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(config: ConfigService) {
    const secret = config.get<string>('JWT_SECRET')
    if (!secret) throw new Error('JWT_SECRET is not set')
    super({
      jwtFromRequest: ExtractJwt.fromExtractors([
        extractToken,
        ExtractJwt.fromAuthHeaderAsBearerToken(),
      ]),
      ignoreExpiration: false,
      secretOrKey: secret,
    })
  }

  validate(payload: JwtPayload): RequestUser {
    if (!payload?.sub) throw new UnauthorizedException()
    return { id: payload.sub, email: payload.email }
  }
}
