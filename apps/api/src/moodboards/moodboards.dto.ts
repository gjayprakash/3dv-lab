import { Type } from 'class-transformer'
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsNumber,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator'
import { MOOD_BOARD_NAME_MAX } from '@venue/shared'

class SwatchDto {
  // Guards the value before it is ever written into a style attribute.
  @Matches(/^#[0-9a-fA-F]{6}$/, { message: 'Swatch colours must be #rrggbb.' })
  hex!: string

  @IsNumber()
  @Min(0)
  @Max(1)
  weight!: number
}

/**
 * A JPEG data URL, size-capped.
 *
 * The pattern is enforced because these strings are handed straight to an
 * `<img src>` and to a canvas: allowing an arbitrary URL here would let a saved
 * board point at a third-party host, and allowing `svg+xml` would let it carry
 * script.
 */
const DATA_URL = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/

export class CreateMoodBoardDto {
  @IsString()
  @MinLength(1, { message: 'Give the mood board a name.' })
  @MaxLength(MOOD_BOARD_NAME_MAX)
  name!: string

  @IsString()
  @MaxLength(400)
  fileName!: string

  @IsArray()
  @ArrayMaxSize(32)
  @ValidateNested({ each: true })
  @Type(() => SwatchDto)
  swatches!: SwatchDto[]

  // ~8 MB of base64; comfortably above a 2048px JPEG and well under the body cap.
  @IsString()
  @Matches(DATA_URL, { message: 'Preview must be a JPEG, PNG or WebP data URL.' })
  @MaxLength(8_000_000)
  preview!: string

  @IsString()
  @Matches(DATA_URL, { message: 'Thumbnail must be a JPEG, PNG or WebP data URL.' })
  @MaxLength(400_000)
  thumbnail!: string

  @IsInt()
  @Min(1)
  @Max(9999)
  pageCount!: number

  /**
   * The source PDF, base64-encoded (no data-URL prefix).
   *
   * Capped at ~33 MB of base64, which is a 25 MB PDF — large enough for a
   * photo-heavy forty-page board and small enough to stay a single row.
   */
  @IsString()
  @Matches(/^[A-Za-z0-9+/=]+$/, { message: 'File must be base64-encoded.' })
  @MaxLength(33_000_000, { message: 'That PDF is too large (25 MB maximum).' })
  file!: string
}

export class RenameMoodBoardDto {
  @IsString()
  @MinLength(1)
  @MaxLength(MOOD_BOARD_NAME_MAX)
  name!: string
}
