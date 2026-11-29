import { BadRequestException } from '@nestjs/common'
import { Transform, Type, plainToInstance } from 'class-transformer'
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
  validate,
} from 'class-validator'
import type { DecorCategory, DecorSlotId, MountSurface } from '@venue/shared'
import { DECOR_CATEGORIES, DECOR_SLOT_IDS, MOUNT_SURFACES } from '@venue/shared'

const CATEGORIES: readonly DecorCategory[] = DECOR_CATEGORIES.map((entry) => entry.id)

/** Nothing in a venue is smaller than a centimetre or larger than a hall. */
const MIN_METRES = 0.01
const MAX_METRES = 50

class DecorSlotDto {
  @IsIn(DECOR_SLOT_IDS)
  id!: DecorSlotId

  @IsString()
  @MinLength(1)
  @MaxLength(40)
  label!: string

  // Guards the value before it is ever written into a material or a style attribute.
  @Matches(/^#[0-9a-fA-F]{6}$/, { message: 'Slot colours must be #rrggbb.' })
  defaultColor!: string
}

/**
 * The `meta` half of an upload. It arrives as a JSON string inside the
 * multipart body, so it is parsed and validated by hand in `metaFrom` rather
 * than by the global pipe, with the same whitelist rules.
 */
export class DecorMetaDto {
  @IsString()
  @MinLength(1, { message: 'Give the object a name.' })
  @MaxLength(80)
  name!: string

  @IsIn(CATEGORIES)
  category!: DecorCategory

  @IsIn(MOUNT_SURFACES)
  mount!: MountSurface

  /** `[width, depth]` in metres. */
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(2)
  @IsNumber({}, { each: true })
  @Min(MIN_METRES, { each: true })
  @Max(MAX_METRES, { each: true })
  footprint!: [number, number]

  @IsNumber()
  @Min(MIN_METRES)
  @Max(MAX_METRES)
  height!: number

  @IsOptional()
  @IsIn(['round'])
  shape?: 'round'

  @IsOptional()
  @IsBoolean()
  emitsLight?: boolean

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  keywords?: string[]

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3)
  @ValidateNested({ each: true })
  @Type(() => DecorSlotDto)
  slots?: DecorSlotDto[]

  /** Node name -> slot id; values are checked in the service, keys are the model's own. */
  @IsOptional()
  @IsObject()
  nodeSlots?: Record<string, unknown>

  /** Native model units to metres. Bounded so a typo cannot make a chair the size of a city. */
  @IsOptional()
  @IsNumber()
  @Min(0.0001)
  @Max(10_000)
  baseScale?: number
}

/** A query-string flag: only the literal `true` turns it on, since every query value arrives as a string. */
const flag = Transform(({ value }: { value: unknown }) => (value === 'true' ? true : value === 'false' || value === undefined ? false : value))

/** `GET /decor?includeArchived=true`: the owner's deleted items too, for the "Deleted" tab. */
export class ListDecorQueryDto {
  @IsOptional()
  @flag
  @IsBoolean()
  includeArchived?: boolean
}

/** `DELETE /decor/:id?permanent=true`: past archiving, to removing the row and its files. */
export class DeleteDecorQueryDto {
  @IsOptional()
  @flag
  @IsBoolean()
  permanent?: boolean
}

/** The multipart body's text fields: the metadata as one JSON string. */
export class DecorUploadBodyDto {
  @IsString()
  @MaxLength(20_000)
  meta!: string
}

/** Owner-only edits. Everything optional; the model file is not part of it. */
export class UpdateDecorDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name?: string

  @IsOptional()
  @IsIn(CATEGORIES)
  category?: DecorCategory

  @IsOptional()
  @IsIn(MOUNT_SURFACES)
  mount?: MountSurface

  @IsOptional()
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(2)
  @IsNumber({}, { each: true })
  @Min(MIN_METRES, { each: true })
  @Max(MAX_METRES, { each: true })
  footprint?: [number, number]

  @IsOptional()
  @IsNumber()
  @Min(MIN_METRES)
  @Max(MAX_METRES)
  height?: number

  /** `null` clears it back to rectangular. */
  @IsOptional()
  @IsIn(['round', null])
  shape?: 'round' | null

  @IsOptional()
  @IsBoolean()
  emitsLight?: boolean

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  keywords?: string[]

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3)
  @ValidateNested({ each: true })
  @Type(() => DecorSlotDto)
  slots?: DecorSlotDto[]

  /** `null` clears the map: an unpainted model. */
  @IsOptional()
  @IsObject()
  nodeSlots?: Record<string, unknown> | null

  @IsOptional()
  @IsNumber()
  @Min(0.0001)
  @Max(10_000)
  baseScale?: number
}

/**
 * Parses and validates the `meta` JSON string of an upload, with the same
 * rules the global pipe applies to JSON bodies: unknown keys are refused, so
 * a client cannot smuggle a `modelUrl` or an `ownerId` in beside the name.
 */
export async function metaFrom(raw: string | undefined): Promise<DecorMetaDto> {
  if (typeof raw !== 'string' || raw.trim() === '') throw new BadRequestException('The upload is missing its "meta" field.')
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new BadRequestException('The "meta" field is not valid JSON.')
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new BadRequestException('The "meta" field must be an object.')
  const dto = plainToInstance(DecorMetaDto, parsed)
  const errors = await validate(dto, { whitelist: true, forbidNonWhitelisted: true })
  if (errors.length > 0) {
    const messages = errors.flatMap((error) => Object.values(error.constraints ?? {}).concat((error.children ?? []).flatMap((child) => Object.values(child.constraints ?? {}))))
    throw new BadRequestException(messages.length > 0 ? messages : ['The "meta" field is invalid.'])
  }
  return dto
}
