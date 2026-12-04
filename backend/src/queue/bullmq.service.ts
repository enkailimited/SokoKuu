import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JobsOptions, Queue, WorkerOptions } from 'bullmq';

export const SMS_DISPATCH_QUEUE = 'sms-dispatch';

export interface SmsDispatchJob {
  smsLogId: string;
}

@Injectable()
export class BullmqService implements OnModuleDestroy {
  private readonly logger = new Logger(BullmqService.name);
  private readonly enabled: boolean;
  private readonly redisUrl: string;
  private smsQueue: Queue<SmsDispatchJob> | null = null;
  private initializing: Promise<boolean> | null = null;

  constructor(private readonly configService: ConfigService) {
    this.enabled = this.configService.get<string>('BULLMQ_SMS_ENABLED') === 'true';
    this.redisUrl = this.configService.get<string>('REDIS_URL') ?? 'redis://127.0.0.1:6379';
  }

  isEnabled(): boolean {
    return this.enabled;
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

  async ensureReady(): Promise<boolean> {
    if (!this.enabled) return false;
    if (this.smsQueue) return true;
    if (!this.initializing) {
      this.initializing = this.createQueue();
    }
    return this.initializing;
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
    this.smsQueue = null;
  }
}
