import { BadGatewayException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac } from 'crypto';
import { EvpayOperator } from './wallet-billing';

const DEFAULT_CALLBACK_URL = 'https://sokokuu.enkaibusiness.com/api/v1/webhooks/evpay';
const TOKEN_REFRESH_SKEW_MS = 60_000;
const EVPAY_REQUEST_TIMEOUT_MS = 12_000;

interface EvpayEnvelope<T> {
  success?: boolean;
  code?: number;
  message?: string;
  data?: T;
  errors?: {
    code?: string;
    fields?: unknown[];
  };
}

export interface EvpayUssdPaymentData {
  requestId?: string;
  transactionId?: string;
  amount?: number;
  currency?: string;
  status?: string;
  description?: string;
}

export interface EvpayUssdPaymentInput {
  operator: EvpayOperator;
  amountTzs: bigint;
  product: string;
  payerAccountId: string;
  requestId: string;
  idempotencyKey?: string;
  payerName?: string;
  narrative?: string;
}

export interface EvpayUssdPaymentResult {
  requestId?: string;
  transactionId?: string;
  amount?: number;
  currency?: string;
  status?: string;
  description?: string;
}

@Injectable()
export class EvpayClient {
  private readonly logger = new Logger(EvpayClient.name);
  private token: { value: string; expiresAt: number } | null = null;
  private tokenRequest: Promise<string> | null = null;

  constructor(private readonly config: ConfigService) {}

  get isConfigured(): boolean {
    return Boolean(
      this.baseUrl && this.clientId && this.clientSecret && this.signingKey,
    );
  }

  get callbackUrl(): string {
    const configured = this.config.get<string>('EVPAY_CALLBACK_URL')?.trim();
    const callbackUrl = configured || DEFAULT_CALLBACK_URL;
    try {
      const parsed = new URL(callbackUrl);
      if (parsed.protocol !== 'https:') {
        throw new Error('callback URL must use HTTPS');
      }
      return parsed.toString();
    } catch {
      throw new BadGatewayException('EVPAY_CALLBACK_URL must be an absolute HTTPS URL.');
    }
  }

  async createMobileMoneyPayment(
    input: EvpayUssdPaymentInput,
  ): Promise<EvpayUssdPaymentResult> {
    if (!Number.isSafeInteger(Number(input.amountTzs))) {
      throw new BadGatewayException('EvPay amount exceeds the safe integer range.');
    }

    const rawBody = JSON.stringify({
      fsOperator: input.operator,
      amount: Number(input.amountTzs),
      product: input.product,
      callbackUrl: this.callbackUrl,
      currency: 'TZS',
      payerAccountId: input.payerAccountId,
      requestId: input.requestId,
      ...(input.payerName ? { payerName: input.payerName } : {}),
      narrative: input.narrative,
    });

    const data = await this.signedPost<EvpayUssdPaymentData>(
      '/api/v1/payment/ussd',
      rawBody,
      input.idempotencyKey,
    );

    return {
      requestId: data.requestId,
      transactionId: data.transactionId,
      amount: data.amount,
      currency: data.currency,
      status: data.status ?? 'PENDING',
      description: data.description,
    };
  }

  private get baseUrl(): string {
    return (this.config.get<string>('EVPAY_BASE_URL') ?? '').replace(/\/+$/, '');
  }

  private get clientId(): string {
    return this.config.get<string>('EVPAY_CLIENT_ID') ?? '';
  }

  private get clientSecret(): string {
    return this.config.get<string>('EVPAY_CLIENT_SECRET') ?? '';
  }

  private get signingKey(): string {
    return this.config.get<string>('EVPAY_SIGNING_KEY') ?? '';
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.token.expiresAt > Date.now() + TOKEN_REFRESH_SKEW_MS) {
      return this.token.value;
    }
    if (this.tokenRequest) {
      return this.tokenRequest;
    }

    this.tokenRequest = this.fetchAccessToken().finally(() => {
      this.tokenRequest = null;
    });
    return this.tokenRequest;
  }

  private async fetchAccessToken(): Promise<string> {
    const response = await fetch(`${this.baseUrl}/api/auth/v1`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(EVPAY_REQUEST_TIMEOUT_MS),
      body: JSON.stringify({
        clientId: this.clientId,
        clientSecret: this.clientSecret,
      }),
    });
    const payload = await this.readEnvelope<{
      accessToken?: string;
      expiresIn?: number;
    }>(response, 'EvPay authentication');

    if (!payload.accessToken) {
      throw new BadGatewayException('EvPay authentication returned no access token.');
    }

    const expiresIn = Number.isFinite(payload.expiresIn)
      ? Number(payload.expiresIn)
      : 36000;
    this.token = {
      value: payload.accessToken,
      expiresAt: Date.now() + Math.max(60, expiresIn - 60) * 1000,
    };
    this.logger.debug(`EvPay access token acquired; expires in ${expiresIn}s.`);
    return payload.accessToken;
  }

  private async signedPost<T>(
    path: string,
    rawBody: string,
    idempotencyKey?: string,
  ): Promise<T> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const token = await this.accessToken();
      const timestamp = Date.now().toString();
      const signature = createHmac('sha256', this.signingKey)
        .update(`${timestamp}.`)
        .update(rawBody)
        .digest('hex');

      const response = await fetch(`${this.baseUrl}${path}`, {
        method: 'POST',
        signal: AbortSignal.timeout(EVPAY_REQUEST_TIMEOUT_MS),
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'X-Timestamp': timestamp,
          'X-Signature': signature,
          ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
        },
        body: rawBody,
      });

      if (response.status === 401 && attempt === 0) {
        // The cached token may have been revoked or expired early. Force one
        // fresh token before failing the payment request.
        this.token = null;
        continue;
      }

      return this.readEnvelope<T>(response, `EvPay ${path}`);
    }

    throw new BadGatewayException('EvPay rejected the request after token refresh.');
  }

  private async readEnvelope<T>(
    response: Response,
    operation: string,
  ): Promise<T> {
    const text = await response.text();
    let payload: EvpayEnvelope<T> = {};
    try {
      payload = text ? (JSON.parse(text) as EvpayEnvelope<T>) : {};
    } catch {
      payload = {};
    }

    if (!response.ok || payload.success === false || !payload.data) {
      const detail =
        typeof payload.message === 'string'
          ? payload.message
          : response.statusText || 'unexpected response';
      throw new BadGatewayException(`${operation} failed: ${detail}`);
    }

    return payload.data;
  }
}
