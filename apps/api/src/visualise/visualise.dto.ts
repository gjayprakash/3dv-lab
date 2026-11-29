import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength } from 'class-validator'
import type { AreaKind, BaseImage, EventFunction, StyleSource, VideoAspect, VideoResolution } from '@venue/shared'
import {
  AREA_KINDS, BASE_IMAGES, EVENT_FUNCTIONS, STYLE_SOURCES, VIDEO_ASPECTS, VIDEO_RESOLUTIONS,
  VISUALISE_CANVAS_NAME_MAX, VISUALISE_FOLDER_DESCRIPTION_MAX, VISUALISE_FOLDER_NAME_MAX, VISUALISE_NOTES_MAX,
} from '@venue/shared'

/** The most looks one request may ask for, whatever the deployment's default. */
const REQUEST_MAX_OUTPUTS = 8

const FUNCTION_MESSAGE = 'Pick a function: haldi, mehendi, sangeet, pheras, reception or other.'
const AREA_MESSAGE = 'Pick an area: hall, lawn, rooftop, poolside or other.'

/** The text fields that may travel beside the photo when a canvas is created. */
export class CreateCanvasBodyDto {
  @IsOptional()
  @IsString()
  @MaxLength(VISUALISE_CANVAS_NAME_MAX)
  name?: string

  /** Which folder to file the new venue under; absent leaves it Unfiled. */
  @IsOptional()
  @IsUUID()
  folderId?: string
}

export class UpdateCanvasDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(VISUALISE_CANVAS_NAME_MAX)
  name?: string

  @IsOptional()
  @IsIn(EVENT_FUNCTIONS, { message: FUNCTION_MESSAGE })
  eventFunction?: EventFunction

  @IsOptional()
  @IsIn(AREA_KINDS, { message: AREA_MESSAGE })
  areaKind?: AreaKind

  @IsOptional()
  @IsIn(STYLE_SOURCES, { message: 'Pick a source: moodboard or reference.' })
  source?: StyleSource

  @IsOptional()
  @IsIn(BASE_IMAGES, { message: 'Pick a base: original or cleaned.' })
  baseImage?: BaseImage

  /**
   * Which folder this venue is filed under.
   *
   * Three states, and they have to stay distinguishable: the key absent leaves
   * the folder alone, `null` takes the venue out of every folder, and a uuid
   * moves it. `@IsOptional()` skips validation for `null` as well as
   * `undefined`, which is exactly the shape wanted here — and the service
   * reads `'folderId' in dto` rather than a truthiness check.
   */
  @IsOptional()
  @IsUUID()
  folderId?: string | null
}

/** A folder is a name and nothing else; it may be created without one. */
/** Which look on the canvas is being shared. */
export class ShareLookDto {
  @IsUUID()
  outputId!: string
}

/**
 * The text parts of a multipart create; the cover picture is the `cover` file
 * beside them. Multipart delivers every field as a string, so a description
 * left blank arrives as `''` rather than absent — the service reads that as
 * "none" rather than storing an empty line.
 */
export class CreateFolderDto {
  @IsString()
  @MinLength(1)
  @MaxLength(VISUALISE_FOLDER_NAME_MAX)
  name!: string

  @IsOptional()
  @IsString()
  @MaxLength(VISUALISE_FOLDER_DESCRIPTION_MAX)
  description?: string
}

/** Both optional: whichever is present is written, the other is left alone. */
export class UpdateFolderDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(VISUALISE_FOLDER_NAME_MAX)
  name?: string

  @IsOptional()
  @IsString()
  @MaxLength(VISUALISE_FOLDER_DESCRIPTION_MAX)
  description?: string
}

/**
 * A run on a canvas. With a theme the look comes from that board or preset;
 * without one, from the canvas's reference photo. The function and area fall
 * back to what the canvas remembers, and are remembered again when given.
 */
export class CreateRunDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  themeId?: string

  @IsOptional()
  @IsIn(EVENT_FUNCTIONS, { message: FUNCTION_MESSAGE })
  eventFunction?: EventFunction

  @IsOptional()
  @IsIn(AREA_KINDS, { message: AREA_MESSAGE })
  areaKind?: AreaKind

  @IsOptional()
  @IsString()
  @MaxLength(VISUALISE_NOTES_MAX)
  notes?: string

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(REQUEST_MAX_OUTPUTS)
  count?: number
}

export class RebriefVisualisationDto {
  @IsOptional()
  @IsString()
  @MaxLength(VISUALISE_NOTES_MAX)
  notes?: string

  @IsOptional()
  @IsString()
  @MaxLength(2_000)
  concept?: string
}

/**
 * What the modal sends. Every field is checked again in the service against
 * the model's own capabilities — this only rejects what is not a setting at
 * all, so a stale tab gets a sentence rather than a stack trace.
 */
export class CreateVideoDto {
  @IsUUID()
  outputId!: string

  /** The shot is always the walk; these say what to film it at, each checked against the model. */
  @IsInt()
  @Min(1)
  @Max(300)
  durationSeconds!: number

  @IsIn(VIDEO_RESOLUTIONS, { message: 'Pick 720p or 1080p.' })
  resolution!: VideoResolution

  @IsIn(VIDEO_ASPECTS, { message: 'Pick landscape or portrait.' })
  aspect!: VideoAspect

  @IsBoolean()
  audio!: boolean
}
