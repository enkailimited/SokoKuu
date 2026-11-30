import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '@common/security/decorators';
import {
  CreateUserSavedLocationDto,
  UpdateUserSavedLocationDto,
} from './dto/user-locations.dto';
import { UserLocationsService } from './user-locations.service';

@ApiTags('My Locations')
@ApiBearerAuth('bearer')
@Controller('api/v1/account/locations')
export class UserLocationsController {
  constructor(private readonly userLocationsService: UserLocationsService) {}

  @Get()
  @ApiOperation({ summary: 'List saved Merchant / Consumer locations with route pin-points' })
  list(@CurrentUser('sub') userId: string) {
    return this.userLocationsService.list(userId);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Save a new auto-GPS location and main-road route pin-points' })
  @ApiResponse({ status: 201, description: 'Location saved with PostGIS geography' })
  create(@CurrentUser('sub') userId: string, @Body() dto: CreateUserSavedLocationDto) {
    return this.userLocationsService.create(userId, dto);
  }

  @Patch(':locationId')
  @ApiOperation({ summary: 'Update a saved location pin, main road, or route pin-points' })
  update(
    @CurrentUser('sub') userId: string,
    @Param('locationId', new ParseUUIDPipe()) locationId: string,
    @Body() dto: UpdateUserSavedLocationDto,
  ) {
    return this.userLocationsService.update(userId, locationId, dto);
  }

  @Delete(':locationId')
  @ApiOperation({ summary: 'Delete a saved location' })
  remove(
    @CurrentUser('sub') userId: string,
    @Param('locationId', new ParseUUIDPipe()) locationId: string,
  ) {
    return this.userLocationsService.remove(userId, locationId);
  }
}
