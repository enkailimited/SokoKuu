import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Job, Worker } from 'bullmq';
import { BullmqService, SMS_DISPATCH_QUEUE, SmsDispatchJob } from '@queue/bullmq.service';
import { OutboundSmsService } from './outbound-sms.service';

@Injectable()
export class SmsQueueWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SmsQueueWorker.name);
  private worker: Worker<SmsDispatchJob> | null = null;

  constructor(
    private readonly bullmqService: BullmqService,
    private readonly outboundSmsService: OutboundSmsService,
  ) {}

  async onModuleInit(): Promise<void> {
    if (!(await this.bullmqService.ensureReady())) return;

    try {
      this.worker = new Worker<SmsDispatchJob>(
        SMS_DISPATCH_QUEUE,
        async (job: Job<SmsDispatchJob>) => {
          await this.outboundSmsService.dispatchSmsLog(job.data.smsLogId);
        },
        {
          connection: this.bullmqService.connectionOptions(),
          concurrency: 3,
        },
      );
      this.worker.on('error', (error) => {
        this.logger.error(`BullMQ SMS worker error: ${error.message}`);
      });
      await this.worker.waitUntilReady();
      this.logger.log('BullMQ SMS worker started.');
    } catch (error) {
      this.logger.error(
        `BullMQ SMS worker did not start; Postgres relay remains active: ${error instanceof Error ? error.message : String(error)}`,
      );
      await this.worker?.close();
      this.worker = null;
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
    this.worker = null;
  }
}
