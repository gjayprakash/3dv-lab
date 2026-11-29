import { Injectable } from '@nestjs/common'
import { AuthGuard } from '@nestjs/passport'

/** Rejects a request unless it carries a valid session token. */
@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {}
