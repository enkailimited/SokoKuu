import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Job, Worker } from 'bullmq';
import {
  BullmqService,
  SCHEDULED_MAINTENANCE_QUEUE,
  ScheduledMaintenanceJob,
} from '@queue/bullmq.service';
import { RetentionCronService } from './retention-cron.service';

@Injectable()
export class ScheduledMaintenanceWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ScheduledMaintenanceWorker.name);
  private worker: Worker<ScheduledMaintenanceJob> | null = null;

  constructor(
    private readonly bullmqService: BullmqService,
    private readonly retentionService: RetentionCronService,
  ) {}

  async onModuleInit(): Promise<void> {
    const queue = await this.bullmqService.ensureScheduledReady();
    if (!queue) return;
    try {
      await queue.upsertJobScheduler(
        'weekly-retention-tz',
        { pattern: '0 0 2 * * 0', tz: 'Africa/Dar_es_Salaam' },
        { name: 'weekly-retention', data: { task: 'weekly-retention' } },
      );
      this.worker = new Worker<ScheduledMaintenanceJob>(
        SCHEDULED_MAINTENANCE_QUEUE,
        async (job: Job<ScheduledMaintenanceJob>) => {
          if (job.data.task === 'weekly-retention') {
            await this.retentionService.runRetentionMaintenance();
          }
        },
        { connection: this.bullmqService.connectionOptions(), concurrency: 1 },
      );
      this.worker.on('error', (error) => {
        this.retentionService.setBullmqSchedulingActive(false);
        this.logger.error(`Scheduled BullMQ worker error: ${error.message}`);
      });
      await this.worker.waitUntilReady();
      this.retentionService.setBullmqSchedulingActive(true);
      this.logger.log('BullMQ scheduled maintenance worker started.');
    } catch (error) {
      this.logger.error(`Scheduled BullMQ worker did not start; local cron remains active: ${error instanceof Error ? error.message : String(error)}`);
      await this.worker?.close();
      this.worker = null;
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.retentionService.setBullmqSchedulingActive(false);
    await this.worker?.close();
    this.worker = null;
  }
}
