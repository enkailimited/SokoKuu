import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, createHmac, timingSafeEqual } from 'crypto';
import { Request } from 'express';

export const EVPAY_SIGNATURE_HEADER = 'x-evpay-signature';
export const EVPAY_API_KEY_HEADER = 'x-evpay-api-key';

function safeHeader(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function constantTimeEquals(provided: string, expected: string): boolean {
  const providedDigest = createHash('sha256').update(provided, 'utf8').digest();
  const expectedDigest = createHash('sha256').update(expected, 'utf8').digest();
  return timingSafeEqual(providedDigest, expectedDigest);
}

@Injectable()
export class EvpayWebhookGuard implements CanActivate {
  constructor(private readonly configService: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const webhookSecret = this.configService.get<string>('EVPAY_WEBHOOK_SECRET');
    const apiKey = this.configService.get<string>('EVPAY_API_KEY');

    if (!webhookSecret || !apiKey) {
      throw new UnauthorizedException('Evpay webhook credentials are not configured.');
    }

    const providedApiKey = safeHeader(request.headers[EVPAY_API_KEY_HEADER]);
    if (!providedApiKey || !constantTimeEquals(providedApiKey, apiKey)) {
      throw new UnauthorizedException('Invalid X-Evpay-Api-Key header.');
    }

    const rawSignature = safeHeader(request.headers[EVPAY_SIGNATURE_HEADER]);
    if (!rawSignature) {
      throw new UnauthorizedException('Missing X-Evpay-Signature header.');
    }
    const providedSignature = rawSignature
      .replace(/^(sha256=|v1=)/i, '')
      .trim()
      .toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(providedSignature)) {
      throw new UnauthorizedException('Malformed X-Evpay-Signature header.');
    }

    const rawBody = (request as Request & { rawBody?: Buffer }).rawBody;
    const signedPayload = rawBody?.length
      ? rawBody
      : Buffer.from(JSON.stringify(request.body ?? {}), 'utf8');
    const expectedSignature = createHmac('sha256', webhookSecret)
      .update(signedPayload)
      .digest('hex');

    const providedDigest = Buffer.from(providedSignature, 'hex');
    const expectedDigest = Buffer.from(expectedSignature, 'hex');
    if (
      providedDigest.length !== expectedDigest.length ||
      !timingSafeEqual(providedDigest, expectedDigest)
    ) {
      throw new UnauthorizedException('Invalid Evpay webhook HMAC signature.');
    }

    return true;
  }
}
