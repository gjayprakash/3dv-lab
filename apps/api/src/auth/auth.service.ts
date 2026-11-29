import { ConflictException, Injectable, UnauthorizedException } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import * as bcrypt from 'bcryptjs'
import type { AuthUser, TourId } from '@venue/shared'
import { TOUR_IDS } from '@venue/shared'
import { PrismaService } from '../prisma/prisma.service'
import type { JwtPayload } from './jwt.strategy'
import type { LoginDto, SignupDto } from './auth.dto'

/** bcrypt work factor. 12 is the common floor for new systems in 2026. */
const SALT_ROUNDS = 12

interface StoredUser {
  id: string
  email: string
  name: string
  password: string
  createdAt: Date
  toursCompleted: string[]
}

const isTourId = (value: string): value is TourId => (TOUR_IDS as readonly string[]).includes(value)

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
  ) {}

  /** Strips the hash. Nothing that reaches a client goes through another path. */
  private static toAuthUser(user: StoredUser): AuthUser {
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      createdAt: user.createdAt.toISOString(),
      // A tour that no longer exists is simply not reported.
      toursCompleted: user.toursCompleted.filter(isTourId),
    }
  }

  async signup(dto: SignupDto): Promise<{ user: AuthUser; token: string }> {
    const email = dto.email.trim().toLowerCase()

    const existing = await this.prisma.user.findUnique({ where: { email } })
    if (existing) {
      throw new ConflictException('An account with that email already exists.')
    }

    const user = await this.prisma.user.create({
      data: {
        email,
        name: dto.name.trim(),
        password: await bcrypt.hash(dto.password, SALT_ROUNDS),
      },
    })

    return { user: AuthService.toAuthUser(user), token: this.sign(user.id, user.email) }
  }

  async login(dto: LoginDto): Promise<{ user: AuthUser; token: string }> {
    const email = dto.email.trim().toLowerCase()
    const user = await this.prisma.user.findUnique({ where: { email } })

    // One message and one code path whether the email is unknown or the
    // password is wrong, so the response cannot be used to enumerate accounts.
    const valid = user ? await bcrypt.compare(dto.password, user.password) : false
    if (!user || !valid) {
      throw new UnauthorizedException('Incorrect email or password.')
    }

    return { user: AuthService.toAuthUser(user), token: this.sign(user.id, user.email) }
  }

  async me(userId: string): Promise<AuthUser> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } })
    if (!user) throw new UnauthorizedException()
    return AuthService.toAuthUser(user)
  }

  /** Records a tour as seen — finished or skipped — so it never auto-starts again. */
  async completeTour(userId: string, tourId: TourId): Promise<AuthUser> {
    const current = await this.prisma.user.findUnique({ where: { id: userId } })
    if (!current) throw new UnauthorizedException()
    if (current.toursCompleted.includes(tourId)) return AuthService.toAuthUser(current)
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: { toursCompleted: { push: tourId } },
    })
    return AuthService.toAuthUser(user)
  }

  private sign(id: string, email: string): string {
    const payload: JwtPayload = { sub: id, email }
    return this.jwt.sign(payload)
  }
}
