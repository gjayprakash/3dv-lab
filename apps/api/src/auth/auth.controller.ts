import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type { CookieOptions, Response } from 'express'
import type { AuthResponse, TourId } from '@venue/shared'
import { TOUR_IDS } from '@venue/shared'
import { AuthService } from './auth.service'
import { LoginDto, SignupDto } from './auth.dto'
import { JwtAuthGuard } from './jwt-auth.guard'
import { AUTH_COOKIE } from './jwt.strategy'
import { CurrentUser } from '../common/current-user.decorator'
import type { RequestUser } from '../common/current-user.decorator'

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly config: ConfigService,
  ) {}

  /**
   * Session cookie options.
   *
   * `httpOnly` keeps the token out of reach of page JavaScript; `sameSite:lax`
   * blocks it from riding along on cross-site requests. `secure` is off in
   * development because localhost is plain HTTP, and a `secure` cookie would
   * simply never be set.
   */
  private cookieOptions(): CookieOptions {
    const production = this.config.get<string>('NODE_ENV') === 'production'
    return {
      httpOnly: true,
      sameSite: 'lax',
      secure: production,
      maxAge: SEVEN_DAYS_MS,
      path: '/',
    }
  }

  @Post('signup')
  async signup(
    @Body() dto: SignupDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResponse> {
    const { user, token } = await this.auth.signup(dto)
    res.cookie(AUTH_COOKIE, token, this.cookieOptions())
    return { user }
  }

  // 200 rather than the default 201: logging in creates nothing.
  @Post('login')
  @HttpCode(200)
  async login(
    @Body() dto: LoginDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResponse> {
    const { user, token } = await this.auth.login(dto)
    res.cookie(AUTH_COOKIE, token, this.cookieOptions())
    return { user }
  }

  @Post('logout')
  @HttpCode(200)
  logout(@Res({ passthrough: true }) res: Response): { ok: true } {
    // Cleared with the same attributes it was set with, or the browser keeps it.
    res.clearCookie(AUTH_COOKIE, { ...this.cookieOptions(), maxAge: undefined })
    return { ok: true }
  }

  /** Used on boot to restore a session from the cookie. */
  @Get('me')
  @UseGuards(JwtAuthGuard)
  async me(@CurrentUser() user: RequestUser): Promise<AuthResponse> {
    return { user: await this.auth.me(user.id) }
  }

  /** Marks a guided tour finished or skipped; either way it does not run again. */
  @Post('tours/:tourId')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  async completeTour(
    @CurrentUser() user: RequestUser,
    @Param('tourId') tourId: string,
  ): Promise<AuthResponse> {
    if (!(TOUR_IDS as readonly string[]).includes(tourId)) throw new BadRequestException('Unknown tour.')
    return { user: await this.auth.completeTour(user.id, tourId as TourId) }
  }
}
