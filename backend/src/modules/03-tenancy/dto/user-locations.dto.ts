import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { AutoGpsCaptureDto } from '@common/dto/geo-capture.dto';

export class CreateUserSavedLocationDto extends AutoGpsCaptureDto {
  @ApiProperty({ example: 'Duka Kuu - Kivule' })
  @IsString()
  @MaxLength(140)
  label!: string;

  @ApiProperty({ example: 'SHOP', enum: ['SHOP', 'WAREHOUSE', 'HOME'] })
  @IsIn(['SHOP', 'WAREHOUSE', 'HOME'])
  locationType!: 'SHOP' | 'WAREHOUSE' | 'HOME';

  @ApiProperty({ example: -6.8205, description: 'Device-captured destination latitude' })
  @Type(() => Number)
  @IsNumber()
  @Min(-11.75)
  @Max(-0.95)
  latitude!: number;

  @ApiProperty({ example: 39.2725, description: 'Device-captured destination longitude' })
  @Type(() => Number)
  @IsNumber()
  @Min(29.3)
  @Max(40.5)
  longitude!: number;

  @ApiPropertyOptional({ example: '11103' })
  @IsOptional()
  @IsString()
  @MaxLength(16)
  postcode?: string;

  @ApiPropertyOptional({ description: 'Merchant profile this location belongs to' })
  @IsOptional()
  @IsUUID()
  businessProfileId?: string;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}

export class UpdateUserSavedLocationDto extends AutoGpsCaptureDto {
  @ApiPropertyOptional({ example: 'Ghala la Kariakoo' })
  @IsOptional()
  @IsString()
  @MaxLength(140)
  label?: string;

  @ApiPropertyOptional({ example: 'WAREHOUSE', enum: ['SHOP', 'WAREHOUSE', 'HOME'] })
  @IsOptional()
  @IsIn(['SHOP', 'WAREHOUSE', 'HOME'])
  locationType?: 'SHOP' | 'WAREHOUSE' | 'HOME';

  @ApiPropertyOptional({ example: -6.8205 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-11.75)
  @Max(-0.95)
  latitude?: number;

  @ApiPropertyOptional({ example: 39.2725 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(29.3)
  @Max(40.5)
  longitude?: number;

  @ApiPropertyOptional({ example: '11103' })
  @IsOptional()
  @IsString()
  @MaxLength(16)
  postcode?: string;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}
