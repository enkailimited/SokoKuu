import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Job, Worker } from 'bullmq';
import { BullmqService, EVPAY_SETTLEMENT_QUEUE, EvpaySettlementJob } from '@queue/bullmq.service';
import { MerchantWalletService } from './wallet.service';

@Injectable()
export class EvpaySettlementWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(EvpaySettlementWorker.name);
  private worker: Worker<EvpaySettlementJob> | null = null;

  constructor(
    private readonly bullmqService: BullmqService,
    private readonly walletService: MerchantWalletService,
  ) {}

  async onModuleInit(): Promise<void> {
    if (!(await this.bullmqService.ensureEvpayReady())) return;
    try {
      this.worker = new Worker<EvpaySettlementJob>(
        EVPAY_SETTLEMENT_QUEUE,
        (job: Job<EvpaySettlementJob>) => this.walletService.processQueuedWebhook(job.data.deliveryId),
        { connection: this.bullmqService.connectionOptions(), concurrency: 2 },
      );
      this.worker.on('error', (error) => this.logger.error(`BullMQ EvPay worker error: ${error.message}`));
      await this.worker.waitUntilReady();
      this.logger.log('BullMQ EvPay settlement worker started.');
    } catch (error) {
      this.logger.error(`EvPay settlement worker did not start: ${error instanceof Error ? error.message : String(error)}`);
      await this.worker?.close();
      this.worker = null;
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
    this.worker = null;
  }
}
