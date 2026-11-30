import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { AuthenticatedUser, TenantContext } from '@common/security/auth.types';
import { CurrentTenant, CurrentUser, Roles } from '@common/security/decorators';
import { Role } from '@common/security/roles.enum';
import {
  CreateRouteBatchDto,
  OrderRouteMapQueryDto,
  ZoneRouteBatchQueryDto,
} from './dto/route-batches.dto';
import { MerchantRouteBatchesService } from './merchant-route-batches.service';

@ApiTags('Merchant Orders')
@ApiBearerAuth('bearer')
@Controller('api/v1')
export class MerchantRouteBatchesController {
  constructor(private readonly merchantRouteBatchesService: MerchantRouteBatchesService) {}

  @Get('merchant/orders/zone-route-batches')
  @Roles(Role.WHOLESALER, Role.RETAILER, Role.SUPPLIER, Role.SUPER_ADMIN)
  @ApiQuery({ name: 'date', required: true, example: '2026-11-25' })
  @ApiOperation({ summary: 'Group Merchant orders by delivery zone (Kanda / Eneo) and date' })
  getZoneRouteBatches(
    @Query() query: ZoneRouteBatchQueryDto,
    @CurrentUser() user: AuthenticatedUser,
    @CurrentTenant() tenantContext?: TenantContext,
  ) {
    return this.merchantRouteBatchesService.getZoneRouteBatches(query.date, user, tenantContext);
  }

  @Post('merchant/orders/route-batches')
  @Roles(Role.WHOLESALER, Role.RETAILER, Role.SUPPLIER, Role.SUPER_ADMIN)
  @ApiOperation({ summary: 'Create a geographically ordered route batch and optionally assign a Driver' })
  @ApiResponse({ status: 201, description: 'Route batch created with ordered stops' })
  createRouteBatch(
    @Body() dto: CreateRouteBatchDto,
    @CurrentUser() user: AuthenticatedUser,
    @CurrentTenant() tenantContext?: TenantContext,
  ) {
    return this.merchantRouteBatchesService.createRouteBatch(dto, user, tenantContext);
  }

  @Get('merchant/orders/:orderId/route-map')
  @Roles(Role.WHOLESALER, Role.RETAILER, Role.SUPPLIER, Role.SUPER_ADMIN)
  @ApiQuery({ name: 'batchId', required: false })
  @ApiOperation({ summary: 'Map telemetry for one order or a complete zone route batch' })
  getRouteMap(
    @Param('orderId', new ParseUUIDPipe()) orderId: string,
    @Query() query: OrderRouteMapQueryDto,
    @CurrentUser() user: AuthenticatedUser,
    @CurrentTenant() tenantContext?: TenantContext,
  ) {
    return this.merchantRouteBatchesService.getRouteMap(
      { orderId, batchId: query.batchId },
      user,
      tenantContext,
    );
  }
}
