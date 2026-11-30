import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsISO8601,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

/**
 * One ordered pin-point on the walk from a known main road / bus stop to a
 * doorstep. Coordinates are always captured from the device — users never
 * supply raw latitude/longitude text.
 */
export class RoutePinPointDto {
  @ApiProperty({ example: 1, minimum: 1, maximum: 50 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  step!: number;

  @ApiProperty({ example: 'Kona ya kwanza kulia baada ya Msikiti' })
  @IsString()
  @MaxLength(240)
  title!: string;

  @ApiPropertyOptional({ example: 'Enda mita 40 kisha geuka kushoto' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  instruction?: string;

  @ApiProperty({ example: -6.8205 })
  @Type(() => Number)
  @IsNumber()
  @Min(-11.75)
  @Max(-0.95)
  latitude!: number;

  @ApiProperty({ example: 39.2725 })
  @Type(() => Number)
  @IsNumber()
  @Min(29.3)
  @Max(40.5)
  longitude!: number;

  @ApiPropertyOptional({ example: '2026-11-25T09:15:00.000Z' })
  @IsOptional()
  @IsISO8601()
  capturedAt?: string;
}

/** Shared geo-capture contract for leads and saved locations. */
export abstract class AutoGpsCaptureDto {
  @ApiPropertyOptional({ example: 'Kivule' })
  @IsOptional()
  @IsString()
  @MaxLength(140)
  zoneWard?: string;

  @ApiPropertyOptional({ example: 'Barabara ya Pugu - Kituo cha Kivule Mwisho' })
  @IsOptional()
  @IsString()
  @MaxLength(240)
  mainRoadName?: string;

  @ApiPropertyOptional({ example: -6.8205 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-11.75)
  @Max(-0.95)
  destinationLatitude?: number;

  @ApiPropertyOptional({ example: 39.2725 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(29.3)
  @Max(40.5)
  destinationLongitude?: number;

  @ApiPropertyOptional({ type: [RoutePinPointDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => RoutePinPointDto)
  routePinPoints?: RoutePinPointDto[];
}
