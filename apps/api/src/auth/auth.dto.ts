import { IsEmail, IsString, MaxLength, MinLength } from 'class-validator'

/**
 * Request shapes, validated by the global `ValidationPipe`.
 *
 * These mirror `SignupRequest` / `LoginRequest` in @venue/shared; the classes
 * exist because `class-validator` needs decorated runtime classes, which
 * interfaces cannot provide.
 */
export class SignupDto {
  @IsEmail({}, { message: 'Enter a valid email address.' })
  email!: string

  // 8 is the floor; the hash cost, not the length cap, is what matters above it.
  @IsString()
  @MinLength(8, { message: 'Password must be at least 8 characters.' })
  @MaxLength(200)
  password!: string

  @IsString()
  @MinLength(1, { message: 'Name is required.' })
  @MaxLength(120)
  name!: string
}

export class LoginDto {
  @IsEmail({}, { message: 'Enter a valid email address.' })
  email!: string

  @IsString()
  @MinLength(1, { message: 'Password is required.' })
  password!: string
}
