import 'reflect-metadata';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { json, Request } from 'express';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { configureOutboundIpFamily } from '@config/outbound-network';
import { setupSwagger } from '@config/swagger.config';
import { AppModule } from './app.module';

export function configureApp(app: INestApplication): void {
  const configService = app.get(ConfigService);
  const isProduction = configService.get<string>('NODE_ENV') === 'production';

  // Production traffic reaches Nest only through the local Nginx reverse
  // proxy. Trust exactly that proxy so IP-based throttling/audit records use
  // the client address from X-Forwarded-For, rather than the proxy address.
  if (isProduction) {
    const express = app.getHttpAdapter().getInstance() as {
      set(setting: string, value: unknown): void;
    };
    express.set('trust proxy', 1);
  }

  app.useLogger(app.get(Logger));
  app.use(helmet());
  // Preserve the exact bytes so Evpay webhook HMAC signatures can be verified.
  app.use(
    json({
      limit: '1mb',
      verify: (req, _res, buf) => {
        (req as Request & { rawBody?: Buffer }).rawBody = Buffer.from(buf);
      },
    }),
  );

  const allowedOriginsRaw =
    configService.get<string>('CORS_ORIGINS') ??
    configService.get<string>('CORS_ALLOWED_ORIGINS') ??
    'http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173,https://sokokuu.tz';
  const allowedOrigins = allowedOriginsRaw
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  app.enableCors({
    origin: allowedOrigins,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-NextSMS-Gateway-Token',
      'X-Evpay-Api-Key',
      'X-EvPay-Signature',
      'X-EvPay-Delivery',
      'X-EvPay-Event',
      'X-Timestamp',
      'X-Idempotency-Key',
      'X-Merchant-Profile-Id',
    ],
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: {
        enableImplicitConversion: false,
      },
    }),
  );

  app.enableShutdownHooks();
  setupSwagger(app);
}

async function bootstrap(): Promise<void> {
  process.env.TZ = process.env.TZ ?? 'Africa/Dar_es_Salaam';

  const app = await NestFactory.create(AppModule, {
    bufferLogs: true,
    bodyParser: false,
  });
  configureApp(app);

  const configService = app.get(ConfigService);
  // Must run before the first outbound EvPay request so the shared DNS /
  // socket defaults are already in effect.
  configureOutboundIpFamily(configService.get<boolean>('EVPAY_FORCE_IPV4') ?? true);
  const port = configService.get<number>('PORT') ?? 8080;
  // Nginx terminates public traffic in production. Binding Nest to loopback
  // prevents any accidental firewall/configuration change from exposing the
  // backend directly without TLS, proxy limits, and static security headers.
  if (configService.get<string>('NODE_ENV') === 'production') {
    await app.listen(port, '127.0.0.1');
  } else {
    await app.listen(port);
  }
}

if (require.main === module) {
  void bootstrap();
}
