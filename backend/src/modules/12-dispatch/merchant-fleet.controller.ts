import {
  Body,
  Controller,
  DefaultValuePipe,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { AuthenticatedUser, TenantContext } from '@common/security/auth.types';
import { CurrentTenant, CurrentUser, Roles } from '@common/security/decorators';
import { Role } from '@common/security/roles.enum';
import { DriverQueueService } from './driver-queue.service';
import {
  AttachMerchantDriverDto,
  DispatchRouteBatchDto,
  DriverShiftDto,
  FleetCapacitySettingsDto,
  UpdateMerchantDriverDto,
} from './fleet.dto';
import { MerchantFleetService } from './merchant-fleet.service';

const MERCHANT_ROLES = [Role.WHOLESALER, Role.RETAILER, Role.SUPPLIER, Role.SUPER_ADMIN];

@ApiTags('Merchant Fleet & Delivery Queue')
@ApiBearerAuth('bearer')
@Controller('api/v1')
export class MerchantFleetController {
  constructor(
    private readonly fleet: MerchantFleetService,
    private readonly queue: DriverQueueService,
  ) {}

  @Get('merchant/delivery-batches')
  @Roles(...MERCHANT_ROLES)
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'date', required: false, example: '2026-11-30' })
  @ApiOperation({ summary: 'List Merchant delivery batches in queue order' })
  listBatches(
    @Query('status') status: string | undefined,
    @Query('date') date: string | undefined,
    @CurrentUser() user: AuthenticatedUser,
    @CurrentTenant() tenant?: TenantContext,
  ) {
    return this.queue.listBatches(user, tenant, status, date);
  }

  @Get('merchant/driver-queue')
  @Roles(...MERCHANT_ROLES)
  @ApiQuery({ name: 'batchId', required: false })
  @ApiOperation({
    summary:
      'Deterministic driver queue: smallest suitable vehicle, fewest active batches, longest idle, closest GPS',
  })
  driverQueue(
    @Query('batchId') batchId: string | undefined,
    @CurrentUser() user: AuthenticatedUser,
    @CurrentTenant() tenant?: TenantContext,
  ) {
    return this.queue.rankedDrivers(user, tenant, batchId);
  }

  @Post('merchant/delivery-batches/:batchId/dispatch')
  @HttpCode(HttpStatus.OK)
  @Roles(...MERCHANT_ROLES)
  @ApiOperation({ summary: 'Auto-dispatch a batch or override with one/more Merchant fleet drivers' })
  dispatchBatch(
    @Param('batchId', ParseUUIDPipe) batchId: string,
    @Body() dto: DispatchRouteBatchDto,
    @CurrentUser() user: AuthenticatedUser,
    @CurrentTenant() tenant?: TenantContext,
  ) {
    return this.queue.dispatchBatch(user, tenant, batchId, dto);
  }

  @Get('merchant/fleet/drivers/search')
  @Roles(...MERCHANT_ROLES)
  @ApiQuery({ name: 'q', required: true, description: 'Driver name or phone number' })
  @ApiOperation({ summary: 'Search registered Drivers to attach to this Merchant fleet' })
  searchDrivers(
    @Query('q', new DefaultValuePipe('')) query: string,
    @CurrentUser() user: AuthenticatedUser,
    @CurrentTenant() tenant?: TenantContext,
  ) {
    return this.fleet.searchDrivers(user, query, tenant);
  }

  @Get('merchant/fleet')
  @Roles(...MERCHANT_ROLES)
  @ApiOperation({ summary: 'List Merchant fleet drivers and configured vehicle capacity presets' })
  listFleet(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentTenant() tenant?: TenantContext,
  ) {
    return this.fleet.listFleet(user, tenant);
  }

  @Post('merchant/fleet/drivers')
  @Roles(...MERCHANT_ROLES)
  @ApiOperation({ summary: 'Attach a registered Driver with Merchant-configured vehicle capacity' })
  attachDriver(
    @Body() dto: AttachMerchantDriverDto,
    @CurrentUser() user: AuthenticatedUser,
    @CurrentTenant() tenant?: TenantContext,
  ) {
    return this.fleet.attach(user, dto, tenant);
  }

  @Patch('merchant/fleet/drivers/:linkId')
  @Roles(...MERCHANT_ROLES)
  @ApiOperation({ summary: 'Edit vehicle type, max carton capacity, plate or fleet status' })
  updateDriver(
    @Param('linkId', ParseUUIDPipe) linkId: string,
    @Body() dto: UpdateMerchantDriverDto,
    @CurrentUser() user: AuthenticatedUser,
    @CurrentTenant() tenant?: TenantContext,
  ) {
    return this.fleet.update(user, linkId, dto, tenant);
  }

  @Patch('merchant/fleet/capacity')
  @Roles(...MERCHANT_ROLES)
  @ApiOperation({ summary: 'Update fleet capacity presets and unassigned batch limit' })
  updateCapacity(
    @Body() dto: FleetCapacitySettingsDto,
    @CurrentUser() user: AuthenticatedUser,
    @CurrentTenant() tenant?: TenantContext,
  ) {
    return this.fleet.capacitySettings(user, dto, tenant);
  }

  @Get('driver/shift-status')
  @Roles(Role.DRIVER, Role.SUPER_ADMIN)
  @ApiOperation({ summary: 'Read the persisted Driver online/offline shift state' })
  getShift(@CurrentUser('sub') driverUserId: string) {
    return this.fleet.getShift(driverUserId);
  }

  @Patch('driver/shift-status')
  @Roles(Role.DRIVER, Role.SUPER_ADMIN)
  @ApiOperation({ summary: 'Toggle Driver online/offline for queue eligibility' })
  setShift(@Body() dto: DriverShiftDto, @CurrentUser('sub') driverUserId: string) {
    return this.fleet.setShift(driverUserId, dto.isDriverOnline);
  }
}
