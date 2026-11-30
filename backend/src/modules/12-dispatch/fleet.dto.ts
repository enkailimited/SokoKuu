import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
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
} from 'class-validator';

export const VEHICLE_TYPES = ['BODA', 'BAJAJI', 'KIRIKUU', 'CANTER', 'TRUCK'] as const;
export const FLEET_STATUSES = ['ACTIVE', 'PAUSED', 'REMOVED'] as const;

export class AttachMerchantDriverDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  driverUserId!: string;

  @ApiPropertyOptional({ enum: VEHICLE_TYPES, default: 'BODA' })
  @IsOptional()
  @IsIn(VEHICLE_TYPES)
  vehicleType?: string;

  @ApiProperty({ example: 10, description: 'Merchant-configured max cartons/crates' })
  @IsInt()
  @Min(1)
  @Max(100000)
  maxCartonCapacity!: number;

  @ApiPropertyOptional({ example: 'T123ABC' })
  @IsOptional()
  @Matches(/^[A-Za-z0-9 -]{2,32}$/)
  plateNumber?: string;

  @ApiPropertyOptional({ enum: FLEET_STATUSES })
  @IsOptional()
  @IsIn(FLEET_STATUSES)
  fleetStatus?: string;
}

export class UpdateMerchantDriverDto {
  @ApiPropertyOptional({ enum: VEHICLE_TYPES })
  @IsOptional()
  @IsIn(VEHICLE_TYPES)
  vehicleType?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100000)
  maxCartonCapacity?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^[A-Za-z0-9 -]{2,32}$/)
  plateNumber?: string;

  @ApiPropertyOptional({ enum: FLEET_STATUSES })
  @IsOptional()
  @IsIn(FLEET_STATUSES)
  fleetStatus?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isDriverOnline?: boolean;
}

export class VehicleCapacityPresetsDto {
  @IsInt() @Min(1) @Max(100000) BODA!: number;
  @IsInt() @Min(1) @Max(100000) BAJAJI!: number;
  @IsInt() @Min(1) @Max(100000) KIRIKUU!: number;
  @IsInt() @Min(1) @Max(100000) CANTER!: number;
  @IsInt() @Min(1) @Max(100000) TRUCK!: number;
}

export class FleetCapacitySettingsDto {
  @ApiPropertyOptional({ type: VehicleCapacityPresetsDto })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => VehicleCapacityPresetsDto)
  vehicleCapacityPresets?: VehicleCapacityPresetsDto;

  @ApiProperty({ example: 80 })
  @IsInt()
  @Min(1)
  @Max(100000)
  defaultUnassignedBatchMaxCartons!: number;
}

export class DriverShiftDto {
  @ApiProperty({ example: true })
  @IsBoolean()
  isDriverOnline!: boolean;
}

export class DispatchRouteBatchDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Manual driver override' })
  @IsOptional()
  @IsUUID()
  driverUserId?: string;

  @ApiPropertyOptional({
    type: [String],
    format: 'uuid',
    description: 'Manual multi-driver split override (ordered)',
  })
  @IsOptional()
  @IsArray()
  @IsUUID(undefined, { each: true })
  @ArrayMaxSize(10)
  driverUserIds?: string[];
}
