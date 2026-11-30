import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Roles } from '@common/security/decorators';
import { Role } from '@common/security/roles.enum';
import { DeliveryZonesService } from './delivery-zones.service';

/**
 * Read-only zone order map for the people who actually deliver and fulfil the
 * orders: Super Admin, Merchants and drivers. Writing zones stays Super Admin
 * only in DeliveryZonesController.
 */
@ApiTags('Delivery Zones')
@ApiBearerAuth('bearer')
@Roles(
  Role.SUPER_ADMIN,
  Role.SUPPLIER,
  Role.WHOLESALER,
  Role.RETAILER,
  Role.DRIVER,
  Role.SALES_STAFF,
)
@Controller('api/v1/delivery-zones')
export class DeliveryZoneMapController {
  constructor(private readonly service: DeliveryZonesService) {}

  @Get()
  @ApiOperation({ summary: 'List active delivery zones available to drivers and Merchants' })
  list() {
    return this.service.listActive();
  }

  @Get(':zoneId/order-map')
  @ApiOperation({ summary: 'View the order map and Merchant group for one zone' })
  orderMap(@Param('zoneId', ParseUUIDPipe) zoneId: string) {
    return this.service.getOrderMap(zoneId);
  }
}
