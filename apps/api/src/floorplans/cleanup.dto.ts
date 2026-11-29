import { Type } from 'class-transformer'
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator'

/**
 * A PNG, JPEG or WebP data URL.
 *
 * The images are forwarded to the model gateway, which would fetch an
 * arbitrary URL if handed one, so the only shape accepted is bytes we hold.
 * The length cap is ~1.5 MB of image per picture: a 1200 px page and its
 * overlay fit comfortably, and anything larger is not a floor plan.
 */
const DATA_URL = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/
const MAX_IMAGE_CHARS = 2_000_000

class CleanupCandidateDto {
  @IsInt()
  @Min(0)
  id!: number

  @IsIn(['heavy', 'medium', 'thin'])
  widthClass!: 'heavy' | 'medium' | 'thin'

  @IsBoolean()
  attached!: boolean

  @IsBoolean()
  insideEnvelope!: boolean

  @IsBoolean()
  kept!: boolean

  @IsBoolean()
  curved!: boolean

  @IsBoolean()
  closed!: boolean

  @IsNumber()
  lengthMetres!: number

  @IsObject()
  bboxMetres!: { readonly w: number; readonly h: number }

  @IsOptional()
  @IsString()
  @MaxLength(120)
  nearestText?: string
}

export class CleanupRequestDto {
  @IsString()
  @Matches(DATA_URL, { message: 'Page image must be a PNG, JPEG or WebP data URL.' })
  @MaxLength(MAX_IMAGE_CHARS, { message: 'Page image is too large (1.5 MB maximum).' })
  pageImage!: string

  @IsString()
  @Matches(DATA_URL, { message: 'Overlay image must be a PNG, JPEG or WebP data URL.' })
  @MaxLength(MAX_IMAGE_CHARS, { message: 'Overlay image is too large (1.5 MB maximum).' })
  overlayImage!: string

  @IsArray()
  @ArrayMaxSize(400)
  @ValidateNested({ each: true })
  @Type(() => CleanupCandidateDto)
  candidates!: CleanupCandidateDto[]

  @IsArray()
  @ArrayMaxSize(500)
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  textLabels!: string[]

  @IsOptional()
  @IsNumber()
  metresPerUnit!: number | null

  /** The open project, when the plan is being added from inside one, so the cost is filed under it. */
  @IsOptional()
  @IsUUID()
  projectId?: string
}
