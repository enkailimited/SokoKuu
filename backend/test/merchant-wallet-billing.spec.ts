import './test-env.setup';
import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac } from 'crypto';
import { PrismaService } from '@database/prisma.service';
import { EvpayWebhookGuard } from '@common/security/evpay-webhook.guard';
import { MerchantWalletService } from '@modules/19-marketplace-growth/wallet.service';
import { grossUpAmount } from '@modules/19-marketplace-growth/wallet-billing';

const BUSINESS_ID = '00000000-0000-4000-8000-0000000000dd';
const PLAN_ID = '00000000-0000-4000-8000-000000000003';
const WEBHOOK_SECRET = 'evpay_webhook_shared_secret_1234';
const API_KEY = 'evpay_sandbox_api_key_1234';

function configService(overrides: Record<string, string> = {}) {
  const values: Record<string, string> = {
    NODE_ENV: 'test',
    EVPAY_BASE_URL: 'https://sandbox.evpay.test',
    EVPAY_API_KEY: API_KEY,
    EVPAY_WEBHOOK_SECRET: WEBHOOK_SECRET,
    ...overrides,
  };
  return {
    get: jest.fn((key: string) => values[key]),
  } as unknown as ConfigService;
}

describe('Merchant wallet: exact whole-TZS gross-up', () => {
  it('charges the exact flat amount when pass-through is off', () => {
    expect(grossUpAmount(5000n, 200, false)).toEqual({
      baseAmountTzs: 5000n,
      gatewayFeeTzs: 0n,
      totalChargedTzs: 5000n,
    });
  });

  it('matches Math.ceil(base / (1 - bps / 10000)) exactly for pass-through', () => {
    for (const base of [1000n, 5000n, 10000n, 25000n, 50000n]) {
      const expectedTotal = BigInt(Math.ceil(Number(base) / (1 - 200 / 10000)));
      const result = grossUpAmount(base, 200, true);
      expect(result.totalChargedTzs).toBe(expectedTotal);
      expect(result.gatewayFeeTzs).toBe(expectedTotal - base);
    }
    expect(grossUpAmount(5000n, 200, true).totalChargedTzs).toBe(5103n);
  });

  it('keeps zero bps flat and rejects an invalid basis-points value', () => {
    expect(grossUpAmount(5000n, 0, true).totalChargedTzs).toBe(5000n);
    expect(() => grossUpAmount(5000n, 10000, true)).toThrow();
  });
});

describe('Merchant wallet: Evpay checkout', () => {
  function checkoutService(configOverrides: Record<string, string> = {}) {
    const create = jest.fn(async ({ data }: any) => ({ id: 'wallet-tx-1', ...data }));
    const planFindUnique = jest.fn(async () => ({
      id: PLAN_ID,
      code: 'DAILY_BOOST',
      name: 'Boost ya Siku',
      description: 'Siku moja',
      durationDays: 1,
      priceTzs: 2000n,
      boostMultiplier: 2,
      isActive: true,
    }));
    const sponsorshipCreate = jest.fn(async ({ data }: any) => ({
      id: 'sponsorship-1',
      ...data,
    }));
    const tx = {
      platformServiceFeeConfig: {
        findUniqueOrThrow: jest.fn(async () => ({
          isEnabled: true,
          feePerUnitTzs: 1n,
          minPaymentThresholdTzs: 1000n,
          passThroughGatewayFee: true,
          gatewayFeeBps: 200,
        })),
      },
      platformBoostConfig: {
        findUniqueOrThrow: jest.fn(async () => ({
          isSponsoredBoostEnabled: true,
          dailySponsorshipPriceTzs: 2000n,
          weeklySponsorshipPriceTzs: 15000n,
          dailyBoostMultiplier: 2,
          weeklyBoostMultiplier: 2,
        })),
      },
      platformSponsorshipPlan: { findUnique: planFindUnique },
      merchantSponsorship: { create: sponsorshipCreate },
      merchantWalletTransaction: { create },
    };
    const db = {
      runInTransaction: jest.fn(async (_level: string, cb: (t: any) => any) => cb(tx)),
      merchantWalletTransaction: { update: jest.fn(async () => ({})) },
    } as unknown as PrismaService;
    return {
      service: new MerchantWalletService(db, configService(configOverrides)),
      create,
      planFindUnique,
      sponsorshipCreate,
    };
  }

  it('stores the grossed-up payable amount and transparent gateway fee', async () => {
    const { service, create } = checkoutService();
    const result = await service.checkout(BUSINESS_ID, {
      purpose: 'WALLET_TOPUP',
      baseAmountTzs: '5000',
      mnoNetwork: 'MPESA',
      payerPhoneE164: '+255712345678',
    });
    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        baseAmountTzs: 5000n,
        gatewayFeeTzs: 103n,
        totalChargedTzs: 5103n,
        status: 'PENDING',
      }),
    }));
    expect(result.provider.mode).toBe('SIMULATED');
    expect(result.provider.status).toBe('PENDING');
  });

  it('uses the Admin-prepared plan price, duration and multiplier for boost checkout', async () => {
    const { service, create, planFindUnique, sponsorshipCreate } = checkoutService();
    planFindUnique.mockResolvedValueOnce({
      id: PLAN_ID,
      code: 'DAILY_BOOST',
      name: 'Boost ya Siku',
      description: 'Siku moja',
      durationDays: 1,
      priceTzs: 2000n,
      boostMultiplier: 4,
      isActive: true,
    });

    await service.checkout(BUSINESS_ID, {
      purpose: 'DAILY_BOOST',
      baseAmountTzs: '2000',
      mnoNetwork: 'MPESA',
      payerPhoneE164: '+255712345678',
      planId: PLAN_ID,
    });

    expect(sponsorshipCreate).toHaveBeenCalledWith({ data: expect.objectContaining({
      businessProfileId: BUSINESS_ID,
      tierCode: 'DAILY_BOOST',
      amountPaidTzs: 2000n,
      status: 'PENDING_PAYMENT',
      boostMultiplier: 4,
    }) });
    const sponsorshipData = sponsorshipCreate.mock.calls[0][0].data;
    expect(sponsorshipData.expiresAt.getTime() - sponsorshipData.startsAt.getTime()).toBe(86400000);
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
      txType: 'SPONSORED_BOOST',
      baseAmountTzs: 2000n,
      gatewayFeeTzs: 41n,
      metadata: expect.objectContaining({
        planId: PLAN_ID,
        planCode: 'DAILY_BOOST',
        planDurationDays: 1,
        sponsorshipId: 'sponsorship-1',
      }),
    }) }));
  });

  it('rejects a plan when the price does not match or the purpose does not fit its duration', async () => {
    const wrongPrice = checkoutService();
    await expect(wrongPrice.service.checkout(BUSINESS_ID, {
      purpose: 'DAILY_BOOST',
      baseAmountTzs: '3000',
      mnoNetwork: 'MPESA',
      payerPhoneE164: '+255712345678',
      planId: PLAN_ID,
    })).rejects.toThrow('Plan price is TZS 2000');

    const wrongPurpose = checkoutService();
    wrongPurpose.planFindUnique.mockResolvedValueOnce({
      id: PLAN_ID,
      code: 'WEEKLY_BOOST',
      name: 'Boost ya Wiki',
      description: 'Wiki nzima',
      durationDays: 7,
      priceTzs: 15000n,
      boostMultiplier: 2,
      isActive: true,
    });
    await expect(wrongPurpose.service.checkout(BUSINESS_ID, {
      purpose: 'DAILY_BOOST',
      baseAmountTzs: '15000',
      mnoNetwork: 'MPESA',
      payerPhoneE164: '+255712345678',
      planId: PLAN_ID,
    })).rejects.toThrow('Plan requires WEEKLY_BOOST');
  });
});

describe('Merchant wallet: idempotent Evpay webhook settlement', () => {
  function webhookService(overrides: {
    purpose?: string;
    status?: string;
    metadata?: Record<string, unknown>;
  } = {}) {
    const walletTx = {
      id: 'wallet-tx-1',
      businessProfileId: BUSINESS_ID,
      txRef: 'EVP-20261202-ABCDEF',
      externalProviderRef: null as string | null,
      txType: 'TOP_UP',
      purpose: overrides.purpose ?? 'WALLET_TOPUP',
      baseAmountTzs: 5000n,
      totalChargedTzs: 5103n,
      status: overrides.status ?? 'PENDING',
      metadata: overrides.metadata ?? {},
    };
    const findFirst = jest.fn(async () => walletTx);
    const update = jest.fn(async ({ data }: any) => {
      Object.assign(walletTx, data);
      return { ...walletTx };
    });
    const businessUpdate = jest.fn(async () => ({}));
    const feeUpdate = jest.fn(async () => ({ count: 2 }));
    const walletTxCreate = jest.fn(async ({ data }: any) => ({ id: 'settlement-tx', ...data }));
    const sponsorshipUpdate = jest.fn(async () => ({}));
    const audit = jest.fn(async () => ({}));
    const tx = {
      merchantWalletTransaction: { findFirst, update, create: walletTxCreate },
      businessProfile: { update: businessUpdate },
      merchantServiceFeeEntry: { updateMany: feeUpdate },
      merchantSponsorship: { update: sponsorshipUpdate },
      financialAuditLog: { create: audit },
    };
    const db = {
      runInTransaction: jest.fn(async (_level: string, cb: (t: any) => any) => cb(tx)),
    } as unknown as PrismaService;
    return {
      service: new MerchantWalletService(db, configService()),
      walletTx, findFirst, update, businessUpdate, feeUpdate, walletTxCreate, sponsorshipUpdate, audit,
    };
  }

  const completed = {
    txRef: 'EVP-20261202-ABCDEF',
    externalProviderRef: 'EVP-PROVIDER-001',
    status: 'COMPLETED',
  };

  it('credits a top-up exactly once and ignores a repeated COMPLETED callback', async () => {
    const { service, update, businessUpdate, audit } = webhookService();
    await expect(service.handleWebhook(completed)).resolves.toEqual(expect.objectContaining({
      received: true,
      ignored: false,
      status: 'COMPLETED',
    }));
    expect(businessUpdate).toHaveBeenCalledWith({
      where: { id: BUSINESS_ID },
      data: { serviceWalletBalanceTzs: { increment: 5000n } },
    });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ eventType: 'EVPAY_WALLET_TOPUP_COMPLETED', amountTzs: 5000n }),
    }));

    const second = await service.handleWebhook(completed);
    expect(second).toEqual(expect.objectContaining({ ignored: true, reason: 'ALREADY_SETTLED' }));
    expect(update).toHaveBeenCalledTimes(1);
    expect(businessUpdate).toHaveBeenCalledTimes(1);
    expect(audit).toHaveBeenCalledTimes(1);
  });

  it('marks all UNBILLED fees PAID once for consolidated bill settlement', async () => {
    const { service, feeUpdate, walletTxCreate, businessUpdate } = webhookService({
      purpose: 'SETTLE_UNBILLED_FEES',
    });
    await service.handleWebhook(completed);
    expect(feeUpdate).toHaveBeenCalledWith({
      where: { businessProfileId: BUSINESS_ID, settlementStatus: 'UNBILLED' },
      data: { settlementStatus: 'PAID' },
    });
    expect(walletTxCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ txRef: 'FEESET-EVP-20261202-ABCDEF', txType: 'FEE_SETTLEMENT' }),
    }));
    expect(businessUpdate).not.toHaveBeenCalled();
  });

  it('activates a pending boost sponsorship only on COMPLETED and never on FAILED', async () => {
    const completedBoost = webhookService({
      purpose: 'DAILY_BOOST',
      metadata: { sponsorshipId: 'sponsorship-1' },
    });
    await completedBoost.service.handleWebhook(completed);
    expect(completedBoost.sponsorshipUpdate).toHaveBeenCalledWith({
      where: { id: 'sponsorship-1' },
      data: { status: 'ACTIVE' },
    });

    const failedBoost = webhookService({
      purpose: 'DAILY_BOOST',
      metadata: { sponsorshipId: 'sponsorship-1' },
    });
    await failedBoost.service.handleWebhook({ txRef: completed.txRef, status: 'FAILED' });
    expect(failedBoost.sponsorshipUpdate).not.toHaveBeenCalled();
    expect(failedBoost.audit).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ eventType: 'EVPAY_PAYMENT_FAILED' }),
    }));
  });

  it('records the prepared plan reference when a boost payment completes', async () => {
    const planned = webhookService({
      purpose: 'WEEKLY_BOOST',
      metadata: {
        sponsorshipId: 'sponsorship-1',
        planId: PLAN_ID,
        planCode: 'WEEKLY_BOOST',
      },
    });

    await planned.service.handleWebhook(completed);

    expect(planned.audit).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        eventType: 'EVPAY_BOOST_PAYMENT_COMPLETED',
        details: expect.objectContaining({ planId: PLAN_ID, planCode: 'WEEKLY_BOOST' }),
      }),
    }));
  });
});

describe('Evpay webhook HMAC guard', () => {
  function context(body: Record<string, unknown>, apiKey: string, signature: string) {
    const rawBody = Buffer.from(JSON.stringify(body));
    return {
      switchToHttp: () => ({
        getRequest: () => ({
          headers: {
            'x-evpay-api-key': apiKey,
            'x-evpay-signature': `sha256=${signature}`,
          },
          rawBody,
          body,
        }),
      }),
    } as never;
  }

  it('accepts a correctly signed webhook and rejects tampering', () => {
    const guard = new EvpayWebhookGuard(configService());
    const body = { txRef: 'EVP-TEST', status: 'COMPLETED' };
    const signature = createHmac('sha256', WEBHOOK_SECRET)
      .update(Buffer.from(JSON.stringify(body)))
      .digest('hex');
    expect(guard.canActivate(context(body, API_KEY, signature))).toBe(true);
    expect(() => guard.canActivate(context(body, API_KEY, '0'.repeat(64))))
      .toThrow(UnauthorizedException);
    expect(() => guard.canActivate(context(body, 'wrong-key', signature)))
      .toThrow(UnauthorizedException);
  });
});
