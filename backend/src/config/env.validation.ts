import { z } from 'zod';

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  TZ: z.literal('Africa/Dar_es_Salaam', {
    error: 'TZ must be strictly set to Africa/Dar_es_Salaam',
  }),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_URL: z
    .string()
    .min(1, 'DATABASE_URL is required')
    .refine((val) => /^postgres(ql)?:\/\/.+/.test(val), {
      message: 'DATABASE_URL must be a valid PostgreSQL connection string',
    }),
  REDIS_URL: z
    .string()
    .min(1, 'REDIS_URL is required')
    .refine((val) => /^rediss?:\/\/.+/.test(val), {
      message: 'REDIS_URL must start with redis:// or rediss://',
    }),
  // Phase 1 queue migration. Disabled until the deployed worker and local
  // Redis connectivity have been verified; the Postgres relay remains active.
  BULLMQ_SMS_ENABLED: z.enum(['true', 'false']).default('false'),
  BULLMQ_EVPAY_ENABLED: z.enum(['true', 'false']).default('false'),
  BULLMQ_SCHEDULED_ENABLED: z.enum(['true', 'false']).default('false'),
  RABBITMQ_URL: z
    .string()
    .min(1, 'RABBITMQ_URL is required')
    .refine((val) => /^amqps?:\/\/.+/.test(val), {
      message: 'RABBITMQ_URL must start with amqp:// or amqps://',
    }),
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  JWT_ACCESS_EXPIRES_IN: z.string().min(2).default('15m'),
  JWT_REFRESH_SECRET: z.string().min(32, 'JWT_REFRESH_SECRET must be at least 32 characters'),
  JWT_REFRESH_EXPIRES_IN: z.string().min(2).default('7d'),
  NEXTSMS_WEBHOOK_SHARED_TOKEN: z
    .string()
    .min(16, 'NEXTSMS_WEBHOOK_SHARED_TOKEN must be at least 16 characters'),
  NEXTSMS_API_BASE_URL: z.string().url().default('https://messaging-service.co.tz'),
  NEXTSMS_USERNAME: z.string().optional(),
  NEXTSMS_PASSWORD: z.string().optional(),
  NEXTSMS_API_TOKEN: z.string().optional(),
  NEXTSMS_SENDER_ID: z.string().min(2).max(11).default('SOKOKUU'),
  EVPAY_BASE_URL: z.string().url().default('https://api-uat.evpay.co.tz'),
  EVPAY_CLIENT_ID: z.string().min(8).optional(),
  EVPAY_CLIENT_SECRET: z.string().min(8).optional(),
  EVPAY_SIGNING_KEY: z.string().min(8).optional(),
  EVPAY_WEBHOOK_SECRET: z.string().min(16).optional(),
  EVPAY_CALLBACK_URL: z
    .string()
    .url()
    .default('https://sokokuu.enkaibusiness.com/api/v1/webhooks/evpay'),
  // The EvPay sandbox (api-uat.evpay.co.tz) is fronted by Cloudflare, which
  // rejects IPv6 with HTTP 403 while IPv4 works. Default to forcing IPv4;
  // set to false in production once IPv6 connectivity is confirmed.
  EVPAY_FORCE_IPV4: z
    .string()
    .optional()
    .transform((value) =>
      value === undefined || value.trim() === ''
        ? true
        : !['false', '0', 'no', 'off'].includes(value.trim().toLowerCase()),
    ),
  SECURITY_ADMIN_ALERT_PHONE: z
    .string()
    .regex(/^\+255[67][0-9]{8}$/)
    .optional(),
  QR_TOKEN_HMAC_SECRET: z.string().min(16).optional(),
  QR_TOKEN_TTL_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),
  VAPID_SUBJECT: z.string().min(5).default('mailto:ops@sokokuu.tz'),
  VAPID_PUBLIC_KEY: z.string().min(16, 'VAPID_PUBLIC_KEY is required'),
  VAPID_PRIVATE_KEY: z.string().min(16, 'VAPID_PRIVATE_KEY is required'),
  IMAGEKIT_PUBLIC_KEY: z.string().optional(),
  IMAGEKIT_PRIVATE_KEY: z.string().optional(),
  IMAGEKIT_URL_ENDPOINT: z.string().url().optional(),
  CORS_ORIGINS: z.string().optional(),
  CORS_ALLOWED_ORIGINS: z
    .string()
    .default(
      'http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173,https://sokokuu.tz',
    ),
});

export type ValidatedEnv = z.infer<typeof envSchema>;

export function validateEnv(config: Record<string, unknown>): ValidatedEnv {
  const normalized: Record<string, unknown> = {
    ...config,
    TZ: config.TZ ?? process.env.TZ ?? 'Africa/Dar_es_Salaam',
  };

  const parsed = envSchema.safeParse(normalized);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'ENV'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Startup environment validation failed: ${details}`);
  }

  return parsed.data;
}
