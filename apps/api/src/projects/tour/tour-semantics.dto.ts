import { Type } from 'class-transformer'
import {
  ArrayMaxSize, IsArray, IsBoolean, IsNumber, IsOptional, IsString, MaxLength, ValidateNested,
} from 'class-validator'

/**
 * The plan as the browser describes it.
 *
 * Bounded at every edge, because this is a request body: a plan with ten
 * thousand rooms is not a plan, it is a way to make the server build a very
 * large prompt.
 */

/** More than any real floor plan, and few enough to keep the prompt small. */
const MAX_ROOMS = 60
const MAX_OPENINGS = 200

export class TourRoomDto {
  @IsString() @MaxLength(64) id!: string
  @IsArray() @IsNumber({}, { each: true }) @ArrayMaxSize(2) centre!: number[]
  @IsNumber() area!: number
  @IsArray() @IsString({ each: true }) @ArrayMaxSize(24) furniture!: string[]
}

export class TourOpeningDto {
  @IsString() @MaxLength(64) id!: string
  @IsArray() @IsString({ each: true }) @ArrayMaxSize(2) rooms!: string[]
  @IsArray() @IsNumber({}, { each: true }) @ArrayMaxSize(2) at!: number[]
  @IsNumber() width!: number
  @IsBoolean() exterior!: boolean
}

export class TourSemanticsDto {
  /**
   * Wall ids the model may name as a room's head. The tour does not send
   * them; a request from the studio does.
   */
  @IsOptional() @IsArray() @IsString({ each: true }) @ArrayMaxSize(4000)
  walls?: string[]

  /** Identifies the geometry, so an unchanged plan is answered from the cache. */
  @IsString() @MaxLength(64) planHash!: string

  @IsArray() @ArrayMaxSize(MAX_ROOMS) @ValidateNested({ each: true }) @Type(() => TourRoomDto)
  rooms!: TourRoomDto[]

  @IsArray() @ArrayMaxSize(MAX_OPENINGS) @ValidateNested({ each: true }) @Type(() => TourOpeningDto)
  openings!: TourOpeningDto[]
}
