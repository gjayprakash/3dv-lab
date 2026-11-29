import { Type } from 'class-transformer'
import {
  IsArray,
  IsBoolean,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator'

/**
 * Scene payload validation.
 *
 * The scene is stored as opaque JSONB, but it still arrives from a browser, so
 * the envelope is checked before it is written: the shape of `plan`, `decor`
 * and the rest is verified, while the leaf values inside `surfaces.colors` stay
 * free-form because surface ids are derived from whatever plan was uploaded.
 */
class ScenePlanDto {
  /**
   * Which library plan the venue was built from, when it came from one.
   *
   * A label only — the geometry below is the project's own copy, so a plan that
   * has since been deleted or renamed costs the venue nothing.
   */
  @IsOptional()
  @IsUUID()
  floorPlanId?: string | null

  @IsOptional()
  @IsString()
  @MaxLength(400)
  fileName!: string | null

  @IsNumber()
  fitSize!: number

  @IsArray()
  wallPaths!: unknown[]
}

/** Version 1 scenes embedded the board; still accepted so they can be resaved. */
class LegacyMoodBoardDto {
  @IsOptional()
  @IsString()
  @MaxLength(400)
  fileName!: string | null

  @IsArray()
  swatches!: unknown[]

  @IsOptional()
  @IsString()
  @MaxLength(8_000_000)
  preview!: string | null

  @IsInt()
  pageCount!: number
}

class SceneThemeDto {
  @IsString()
  @MaxLength(80)
  activeThemeId!: string
}

class SceneSurfacesDto {
  @IsObject()
  colors!: Record<string, string>

  @IsArray()
  @IsString({ each: true })
  textured!: string[]
}

export class SceneDocumentDto {
  @IsInt()
  version!: number

  @ValidateNested()
  @Type(() => ScenePlanDto)
  plan!: ScenePlanDto

  /** Library reference; null means the built-in themes drive the palette. */
  @IsOptional()
  @IsUUID()
  moodBoardId!: string | null

  @IsOptional()
  @ValidateNested()
  @Type(() => LegacyMoodBoardDto)
  legacyMoodBoard?: LegacyMoodBoardDto | null

  @ValidateNested()
  @Type(() => SceneThemeDto)
  theme!: SceneThemeDto

  @ValidateNested()
  @Type(() => SceneSurfacesDto)
  surfaces!: SceneSurfacesDto

  @IsArray()
  decor!: unknown[]
}

export class CreateProjectDto {
  @IsString()
  @MinLength(1, { message: 'Give the project a name.' })
  @MaxLength(120)
  name!: string

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string
}

export class UpdateProjectDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string

  @IsOptional()
  @ValidateNested()
  @Type(() => SceneDocumentDto)
  scene?: SceneDocumentDto

  // Present so a caller can leave a hidden item hidden; unrelated to the scene.
  @IsOptional()
  @IsBoolean()
  touch?: boolean
}
