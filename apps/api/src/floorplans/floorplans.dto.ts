import {
  IsArray,
  IsBoolean,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator'
import { FLOOR_PLAN_NAME_MAX } from '@venue/shared'

/**
 * A PNG or JPEG data URL, size-capped.
 *
 * Constrained rather than left an open string because it is handed straight to
 * an `<img src>`: an arbitrary URL would let a stored plan call a third-party
 * host, and `svg+xml` would let it carry script.
 */
const DATA_URL = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/

export class CreateFloorPlanDto {
  @IsString()
  @MinLength(1, { message: 'Give the floor plan a name.' })
  @MaxLength(FLOOR_PLAN_NAME_MAX)
  name!: string

  @IsString()
  @MaxLength(400)
  fileName!: string

  /**
   * The parsed walls.
   *
   * Only checked to be an array here. Its contents are thousands of numbers,
   * and running class-validator over every coordinate would cost far more than
   * the single structural pass the service makes — which also normalises the
   * shape, so what reaches the database is exactly `WallPath[]` and nothing
   * else the client chose to attach.
   */
  @IsArray()
  wallPaths!: unknown[]

  @IsString()
  @Matches(DATA_URL, { message: 'Thumbnail must be a PNG, JPEG or WebP data URL.' })
  @MaxLength(400_000)
  thumbnail!: string

  /** Matches the client's own 2–500 m bound on the longest side. */
  @IsNumber()
  @Min(0.01)
  @Max(10_000)
  fitSize!: number

  @IsInt()
  @Min(1)
  @Max(9999)
  pageCount!: number

  /**
   * The source PDF, base64-encoded (no data-URL prefix).
   *
   * Capped at ~33 MB of base64, which is a 25 MB PDF — the same ceiling mood
   * boards use, and far above any vector floor plan.
   */
  @IsString()
  @Matches(/^[A-Za-z0-9+/=]+$/, { message: 'File must be base64-encoded.' })
  @MaxLength(33_000_000, { message: 'That PDF is too large (25 MB maximum).' })
  file!: string

  /** The parser's own walls, when `wallPaths` are the model's cleaned reading. Same structural pass. */
  @IsOptional()
  @IsArray()
  sourceWallPaths?: unknown[]

  @IsOptional()
  @IsBoolean()
  cleanedWithAi?: boolean
}

export class RevertCleanupDto {
  /** Redrawn by the client from the restored walls; the server has no canvas. */
  @IsOptional()
  @IsString()
  @Matches(DATA_URL, { message: 'Thumbnail must be a PNG, JPEG or WebP data URL.' })
  @MaxLength(400_000)
  thumbnail?: string
}

export class RenameFloorPlanDto {
  @IsString()
  @MinLength(1)
  @MaxLength(FLOOR_PLAN_NAME_MAX)
  name!: string
}
