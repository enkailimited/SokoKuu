import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, timingSafeEqual } from 'crypto';
import { Request } from 'express';

export const EVPAY_SIGNATURE_HEADER = 'x-evpay-signature';
export const EVPAY_DELIVERY_HEADER = 'x-evpay-delivery';
export const EVPAY_EVENT_HEADER = 'x-evpay-event';
export const EVPAY_TIMESTAMP_TOLERANCE_SECONDS = 300;

function safeHeader(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function constantTimeEquals(provided: string, expected: string): boolean {
  const providedDigest = Buffer.from(provided, 'hex');
  const expectedDigest = Buffer.from(expected, 'hex');
  return (
    providedDigest.length === expectedDigest.length &&
    timingSafeEqual(providedDigest, expectedDigest)
  );
}

function parseSignatureHeader(header: string): { timestamp: string; signature: string } | null {
  const parts = new Map<string, string>();
  for (const part of header.split(',')) {
    const separator = part.indexOf('=');
    if (separator <= 0) continue;
    parts.set(part.slice(0, separator).trim(), part.slice(separator + 1).trim());
  }
  const timestamp = parts.get('t');
  const signature = parts.get('v1');
  return timestamp && signature ? { timestamp, signature } : null;
}

@Injectable()
export class EvpayWebhookGuard implements CanActivate {
  constructor(private readonly configService: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const signingSecret =
      this.configService.get<string>('EVPAY_WEBHOOK_SECRET') ??
      this.configService.get<string>('EVPAY_SIGNING_KEY');

    if (!signingSecret) {
      throw new UnauthorizedException('EvPay webhook signing key is not configured.');
    }

    const rawSignature = safeHeader(request.headers[EVPAY_SIGNATURE_HEADER]);
    if (!rawSignature) {
      throw new UnauthorizedException('Missing X-EvPay-Signature header.');
    }

    const parsed = parseSignatureHeader(rawSignature);
    if (!parsed || !/^\d{1,12}$/.test(parsed.timestamp)) {
      throw new UnauthorizedException('Malformed X-EvPay-Signature header.');
    }
    if (!/^[0-9a-f]{64}$/i.test(parsed.signature)) {
      throw new UnauthorizedException('Malformed X-EvPay-Signature digest.');
    }

    const timestampSeconds = Number(parsed.timestamp);
    if (
      Math.abs(Math.floor(Date.now() / 1000) - timestampSeconds) >
      EVPAY_TIMESTAMP_TOLERANCE_SECONDS
    ) {
      throw new UnauthorizedException('Expired X-EvPay-Signature timestamp.');
    }

    const rawBody = (request as Request & { rawBody?: Buffer }).rawBody;
    const signedPayload = rawBody?.length
      ? rawBody
      : Buffer.from(JSON.stringify(request.body ?? {}), 'utf8');
    const expectedSignature = createHmac('sha256', signingSecret)
      .update(`${parsed.timestamp}.`)
      .update(signedPayload)
      .digest('hex');

    if (!constantTimeEquals(parsed.signature, expectedSignature)) {
      throw new UnauthorizedException('Invalid EvPay webhook HMAC signature.');
    }

    return true;
  }
}
