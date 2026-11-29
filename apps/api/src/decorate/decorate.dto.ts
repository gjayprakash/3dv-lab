import { Type } from 'class-transformer'
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator'
import type { DecorateDensity, DecorateLayout } from '@venue/shared'

const LAYOUTS: readonly DecorateLayout[] = ['ceremony', 'reception', 'cocktail', 'ceremony-reception']
const DENSITIES: readonly DecorateDensity[] = ['minimal', 'balanced', 'lavish']

/**
 * A JPEG, PNG or WebP data URL, or an https URL.
 *
 * The board image is forwarded to the model, and a model gateway will fetch an
 * arbitrary URL if handed one — so bytes we already hold are accepted as they
 * are, and a URL is accepted here only in shape: the service then insists it
 * points into our own bucket. `svg+xml` is excluded for the same reason it is
 * everywhere else here.
 */
const DATA_URL = /^(data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+|https:\/\/[^\s"'<>]{1,2000})$/

/**
 * The room brief, validated for shape and size only.
 *
 * The brief is large — a wall list, a palette, the whole catalogue — and every
 * field in it is consumed by the service, which checks what it actually reads
 * (wall ids, catalogue ids, palette hexes) at the point of use. Deep-validating
 * hundreds of numbers here would cost more than it protects.
 */
class RoomBriefDto {
  @IsObject()
  bounds!: Record<string, unknown>

  @IsArray()
  @ArrayMaxSize(4000)
  walls!: unknown[]

  @IsObject()
  axis!: Record<string, unknown>

  @IsObject()
  openRect!: Record<string, unknown>

  @IsArray()
  @ArrayMaxSize(64)
  palette!: unknown[]

  @IsOptional()
  @IsString()
  @Matches(DATA_URL, { message: 'Mood board image must be a JPEG, PNG or WebP data URL, or a stored image URL.' })
  @MaxLength(2_000_000)
  moodBoardImage!: string | null

  /**
   * The parsed plan, drawn by the browser. Data URL only: unlike the mood
   * board there is no stored copy of it, and a URL from the client is a URL
   * the gateway would fetch on our behalf.
   */
  @IsOptional()
  @IsString()
  @Matches(/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/, {
    message: 'Plan image must be a JPEG, PNG or WebP data URL.',
  })
  @MaxLength(2_000_000)
  planImage?: string | null

  @IsArray()
  @ArrayMaxSize(200)
  catalogue!: unknown[]

  /** The room graph. Shape-checked only; the service reads each field where it uses it. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(64)
  rooms?: unknown[]

  /** What the board's scan read off it, capped well above `MAX_BOARD_OBJECTS`. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(64)
  boardObjects?: unknown[]

  @IsObject()
  summary!: Record<string, unknown>
}

export class DecorateRequestDto {
  @ValidateNested()
  @Type(() => RoomBriefDto)
  brief!: RoomBriefDto

  @IsIn(LAYOUTS)
  layout!: DecorateLayout

  @IsIn(DENSITIES)
  density!: DecorateDensity

  @IsOptional()
  @IsString()
  @MaxLength(300)
  notes?: string

  /** Varies the result for "Try another" and defeats gateway caching. */
  @IsInt()
  @Min(0)
  @Max(2_147_483_647)
  seed!: number

  /**
   * The plan already in the room, for the model to refine rather than replace.
   * Shape-checked only: the service reads the few fields it forwards.
   */
  @IsOptional()
  @IsObject()
  base?: Record<string, unknown>

  /** The open project, so the call's cost is filed under it. Shape-checked only; ownership is not needed to bill. */
  @IsOptional()
  @IsUUID()
  projectId?: string
}
