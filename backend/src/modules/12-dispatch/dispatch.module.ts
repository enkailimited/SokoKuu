import { Module } from '@nestjs/common';
import { DispatchController } from './dispatch.controller';
import { DispatchService } from './dispatch.service';
import { DriverQueueService } from './driver-queue.service';
import { MerchantFleetController } from './merchant-fleet.controller';
import { MerchantFleetService } from './merchant-fleet.service';
import { MerchantRouteBatchesController } from './merchant-route-batches.controller';
import { MerchantRouteBatchesService } from './merchant-route-batches.service';

@Module({
  controllers: [DispatchController, MerchantRouteBatchesController, MerchantFleetController],
  providers: [DispatchService, MerchantRouteBatchesService, MerchantFleetService, DriverQueueService],
  exports: [
    DispatchService,
    MerchantRouteBatchesService,
    MerchantFleetService,
    DriverQueueService,
  ],
})
export class DispatchModule {}
