import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JobsOptions, Queue, WorkerOptions } from 'bullmq';

export const SMS_DISPATCH_QUEUE = 'sms-dispatch';
export const EVPAY_SETTLEMENT_QUEUE = 'evpay-settlement';
export const SCHEDULED_MAINTENANCE_QUEUE = 'scheduled-maintenance';

export interface SmsDispatchJob {
  smsLogId: string;
}

export interface EvpaySettlementJob {
  deliveryId: string;
}

export interface ScheduledMaintenanceJob {
  task: 'weekly-retention';
}

@Injectable()
export class BullmqService implements OnModuleDestroy {
  private readonly logger = new Logger(BullmqService.name);
  private readonly enabled: boolean;
  private readonly evpayEnabled: boolean;
  private readonly scheduledEnabled: boolean;
  private readonly redisUrl: string;
  private smsQueue: Queue<SmsDispatchJob> | null = null;
  private evpayQueue: Queue<EvpaySettlementJob> | null = null;
  private scheduledQueue: Queue<ScheduledMaintenanceJob> | null = null;
  private initializing: Promise<boolean> | null = null;

  constructor(private readonly configService: ConfigService) {
    this.enabled = this.configService.get<string>('BULLMQ_SMS_ENABLED') === 'true';
    this.evpayEnabled = this.configService.get<string>('BULLMQ_EVPAY_ENABLED') === 'true';
    this.scheduledEnabled = this.configService.get<string>('BULLMQ_SCHEDULED_ENABLED') === 'true';
    this.redisUrl = this.configService.get<string>('REDIS_URL') ?? 'redis://127.0.0.1:6379';
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  isEvpayEnabled(): boolean {
    return this.evpayEnabled;
  }

  isScheduledEnabled(): boolean {
    return this.scheduledEnabled;
  }

  connectionOptions(): WorkerOptions['connection'] {
    const url = new URL(this.redisUrl);
    const db = url.pathname.length > 1 ? Number.parseInt(url.pathname.slice(1), 10) : 0;

    return {
      host: url.hostname,
      port: Number(url.port || 6379),
      username: url.username ? decodeURIComponent(url.username) : undefined,
      password: url.password ? decodeURIComponent(url.password) : undefined,
      db: Number.isFinite(db) ? db : 0,
      ...(url.protocol === 'rediss:' ? { tls: {} } : {}),
      // BullMQ workers require command retries to be controlled by the worker,
      // not capped by ioredis as the request-path Redis client is.
      maxRetriesPerRequest: null,
      connectTimeout: 2_000,
      enableOfflineQueue: false,
    };
  }

  async enqueueSmsDispatch(smsLogId: string): Promise<boolean> {
    if (!(await this.ensureReady()) || !this.smsQueue) return false;

    try {
      await this.smsQueue.add(
        'dispatch',
        { smsLogId },
        {
          jobId: `sms-${smsLogId}`,
          attempts: 2,
          backoff: { type: 'exponential', delay: 5_000 },
          removeOnComplete: { count: 1_000 },
          removeOnFail: { count: 1_000 },
        } satisfies JobsOptions,
      );
      return true;
    } catch (error) {
      this.logger.warn(
        `Unable to enqueue SMS ${smsLogId}; Postgres relay will handle it: ${error instanceof Error ? error.message : String(error)}`,
      );
      return false;
    }
  }

  async enqueueEvpaySettlement(deliveryId: string): Promise<boolean> {
    if (!(await this.ensureEvpayReady()) || !this.evpayQueue) return false;
    try {
      await this.evpayQueue.add(
        'settle',
        { deliveryId },
        {
          jobId: `evpay-${deliveryId}`,
          attempts: 3,
          backoff: { type: 'exponential', delay: 5_000 },
          removeOnComplete: { count: 1_000 },
          removeOnFail: { count: 1_000 },
        },
      );
      return true;
    } catch (error) {
      this.logger.warn(`Unable to enqueue EvPay delivery ${deliveryId}: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  }

  async ensureReady(): Promise<boolean> {
    if (!this.enabled) return false;
    if (this.smsQueue) return true;
    if (!this.initializing) {
      this.initializing = this.createQueue();
    }
    return this.initializing;
  }

  async ensureEvpayReady(): Promise<boolean> {
    if (!this.evpayEnabled) return false;
    if (this.evpayQueue) return true;
    try {
      const queue = new Queue<EvpaySettlementJob>(EVPAY_SETTLEMENT_QUEUE, {
        connection: this.connectionOptions(),
        defaultJobOptions: { removeOnComplete: { count: 1_000 }, removeOnFail: { count: 1_000 } },
      });
      await queue.waitUntilReady();
      this.evpayQueue = queue;
      this.logger.log(`BullMQ ${EVPAY_SETTLEMENT_QUEUE} queue enabled.`);
      return true;
    } catch (error) {
      this.logger.error(`EvPay BullMQ unavailable; durable delivery will remain pending: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  }

  async ensureScheduledReady(): Promise<Queue<ScheduledMaintenanceJob> | null> {
    if (!this.scheduledEnabled) return null;
    if (this.scheduledQueue) return this.scheduledQueue;
    try {
      const queue = new Queue<ScheduledMaintenanceJob>(SCHEDULED_MAINTENANCE_QUEUE, {
        connection: this.connectionOptions(),
        defaultJobOptions: { removeOnComplete: { count: 100 }, removeOnFail: { count: 100 } },
      });
      await queue.waitUntilReady();
      this.scheduledQueue = queue;
      this.logger.log(`BullMQ ${SCHEDULED_MAINTENANCE_QUEUE} queue enabled.`);
      return queue;
    } catch (error) {
      this.logger.error(`Scheduled BullMQ unavailable; local cron remains active: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  }

  private async createQueue(): Promise<boolean> {
    try {
      const queue = new Queue<SmsDispatchJob>(SMS_DISPATCH_QUEUE, {
        connection: this.connectionOptions(),
        defaultJobOptions: {
          removeOnComplete: { count: 1_000 },
          removeOnFail: { count: 1_000 },
        },
      });
      await queue.waitUntilReady();
      this.smsQueue = queue;
      this.logger.log(`BullMQ ${SMS_DISPATCH_QUEUE} queue enabled.`);
      return true;
    } catch (error) {
      this.initializing = null;
      this.logger.error(
        `BullMQ is unavailable; continuing with Postgres relay: ${error instanceof Error ? error.message : String(error)}`,
      );
      return false;
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.smsQueue?.close();
    await this.evpayQueue?.close();
    await this.scheduledQueue?.close();
    this.smsQueue = null;
    this.evpayQueue = null;
    this.scheduledQueue = null;
  }
}
