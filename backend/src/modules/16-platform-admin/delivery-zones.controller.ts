import {
  Body,
  Controller,
  DefaultValuePipe,
  Get,
  ParseFloatPipe,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Roles } from '@common/security/decorators';
import { Role } from '@common/security/roles.enum';
import { CreateDeliveryZoneDto, UpdateDeliveryZoneDto } from './delivery-zones.dto';
import { DeliveryZonesService } from './delivery-zones.service';

@ApiTags('Platform Administration')
@ApiBearerAuth('bearer')
@Roles(Role.SUPER_ADMIN)
@Controller('api/v1/admin/delivery-zones')
export class DeliveryZonesController {
  constructor(private readonly service: DeliveryZonesService) {}

  @Get()
  @ApiOperation({ summary: 'List Super Admin delivery zones (Kanda za Usafirishaji)' })
  list() {
    return this.service.list();
  }

  @Get('resolve')
  @ApiOperation({ summary: 'Resolve a coordinate or ward to its nearest active delivery zone' })
  resolve(
    @Query('latitude', ParseFloatPipe) latitude: number,
    @Query('longitude', ParseFloatPipe) longitude: number,
    @Query('ward', new DefaultValuePipe('')) ward: string,
    @Query('district', new DefaultValuePipe('')) district: string,
  ) {
    return this.service.resolve(latitude, longitude, ward, district);
  }

  @Get(':zoneId/order-map')
  @ApiOperation({
    summary:
      'Map and list every order in a zone, grouped by Merchant with buyer details',
  })
  orderMap(@Param('zoneId', ParseUUIDPipe) zoneId: string) {
    return this.service.getOrderMap(zoneId);
  }

  @Post()
  @ApiOperation({ summary: 'Create an official delivery zone' })
  create(@Body() dto: CreateDeliveryZoneDto, @CurrentUser('sub') adminId: string) {
    return this.service.create(dto, adminId);
  }

  @Patch(':zoneId')
  @ApiOperation({ summary: 'Edit or activate/deactivate a delivery zone' })
  update(
    @Param('zoneId', ParseUUIDPipe) zoneId: string,
    @Body() dto: UpdateDeliveryZoneDto,
    @CurrentUser('sub') adminId: string,
  ) {
    return this.service.update(zoneId, dto, adminId);
  }
}
