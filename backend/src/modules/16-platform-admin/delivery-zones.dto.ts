import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

const GEO_ESTIMATE_SOURCES = ['MANUAL', 'TANZANIA_LOOKUP'] as const;

export class CreateDeliveryZoneDto {
  @ApiProperty({ example: 'ZONE_KIVULE' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @IsString()
  @Matches(/^ZONE_[A-Z0-9_]{1,60}$/)
  code!: string;

  @ApiProperty({ example: 'Kanda ya Kivule' })
  @IsString()
  @Matches(/\S/)
  @MaxLength(140)
  name!: string;

  @ApiPropertyOptional({ example: 'Tanzania' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  country?: string;

  @ApiPropertyOptional({ example: 'Dar Es Salaam' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  region?: string;

  @ApiPropertyOptional({ example: 'Ilala' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  district?: string;

  @ApiProperty({ example: -6.86 })
  @IsNumber()
  @Min(-90)
  @Max(90)
  centerLatitude!: number;

  @ApiProperty({ example: 39.245 })
  @IsNumber()
  @Min(-180)
  @Max(180)
  centerLongitude!: number;

  @ApiPropertyOptional({ example: 5 })
  @IsOptional()
  @IsNumber()
  @Min(0.1)
  @Max(100)
  radiusKm?: number;

  @ApiPropertyOptional({ example: ['Kivule', 'Kipawa'] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(140, { each: true })
  coveredWards?: string[];

  @ApiPropertyOptional({ example: ['Kivule Station'] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(140, { each: true })
  coveredStreets?: string[];

  @ApiPropertyOptional({ enum: GEO_ESTIMATE_SOURCES, example: 'TANZANIA_LOOKUP' })
  @IsOptional()
  @IsIn(GEO_ESTIMATE_SOURCES)
  geoEstimateSource?: (typeof GEO_ESTIMATE_SOURCES)[number];

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateDeliveryZoneDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(/\S/)
  @MaxLength(140)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(60)
  country?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  region?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  district?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(-90)
  @Max(90)
  centerLatitude?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(-180)
  @Max(180)
  centerLongitude?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0.1)
  @Max(100)
  radiusKm?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(140, { each: true })
  coveredWards?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(140, { each: true })
  coveredStreets?: string[];

  @ApiPropertyOptional({ enum: GEO_ESTIMATE_SOURCES })
  @IsOptional()
  @IsIn(GEO_ESTIMATE_SOURCES)
  geoEstimateSource?: (typeof GEO_ESTIMATE_SOURCES)[number];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
