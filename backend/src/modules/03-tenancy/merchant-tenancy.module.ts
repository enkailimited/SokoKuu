import { Module } from '@nestjs/common';
import { MerchantProfileLocationController } from './merchant-profile-location.controller';
import { MerchantTenancyService } from './merchant-tenancy.service';
import { UserLocationsController } from './user-locations.controller';
import { UserLocationsService } from './user-locations.service';

@Module({
  controllers: [MerchantProfileLocationController, UserLocationsController],
  providers: [MerchantTenancyService, UserLocationsService],
  exports: [MerchantTenancyService, UserLocationsService],
})
export class MerchantTenancyModule {
  static readonly phaseStatus = 'IMPLEMENTED_PHASE_2';
}
