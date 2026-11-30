import { Module } from '@nestjs/common';
import { DispatchController } from './dispatch.controller';
import { DispatchService } from './dispatch.service';
import { MerchantRouteBatchesController } from './merchant-route-batches.controller';
import { MerchantRouteBatchesService } from './merchant-route-batches.service';

@Module({
  controllers: [DispatchController, MerchantRouteBatchesController],
  providers: [DispatchService, MerchantRouteBatchesService],
  exports: [DispatchService, MerchantRouteBatchesService],
})
export class DispatchModule {}
