import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsDateString, IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';

export class ZoneRouteBatchQueryDto {
  @ApiProperty({ example: '2026-11-25' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'date must be YYYY-MM-DD' })
  date!: string;
}

export class CreateRouteBatchDto {
  @ApiProperty({ example: '2026-11-25' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'date must be YYYY-MM-DD' })
  date!: string;

  @ApiProperty({ example: 'Kivule' })
  @IsString()
  @MaxLength(140)
  deliveryZoneWard!: string;

  @ApiPropertyOptional({ description: 'Driver to assign in the same action' })
  @IsOptional()
  @IsUUID()
  driverUserId?: string;

  @ApiPropertyOptional({ description: 'Optional explicit order selection within the zone' })
  @IsOptional()
  @IsArray()
  @IsUUID(undefined, { each: true })
  orderIds?: string[];
}

export class OrderRouteMapQueryDto {
  @ApiPropertyOptional({ description: 'Return the full route batch map instead of one order' })
  @IsOptional()
  @IsUUID()
  batchId?: string;
}

/** Kept for Swagger equality with the scheduled date contract. */
export class ScheduledDateDto {
  @ApiProperty({ example: '2026-11-25T00:00:00.000Z' })
  @IsDateString()
  scheduledDate!: string;
}
