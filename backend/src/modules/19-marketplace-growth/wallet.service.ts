import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { createHash } from 'crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '@database/prisma.service';
import { BullmqService } from '@queue/bullmq.service';
import { EvpayClient } from './evpay.client';
import { BOOST_CONFIG_ID, FEE_CONFIG_ID } from './service-fee';
import { EvpayWebhookDto, WalletCheckoutDto } from './growth.dto';
import {
  createWalletTxRef,
  grossUpAmount,
  isBoostPurpose,
  isFeeSettlementPurpose,
  toEvpayOperator,
  toTerminalWalletStatus,
} from './wallet-billing';

function metadataRecord(value: Prisma.JsonValue): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function stringField(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

@Injectable()
export class MerchantWalletService {
  private readonly logger = new Logger(MerchantWalletService.name);

  constructor(
    private readonly db: PrismaService,
    private readonly evpay: EvpayClient,
    private readonly bullmqService?: BullmqService,
  ) {}

  async summary(businessProfileId: string, page = 1, limit = 20) {
    const safePage = Math.min(Math.max(page, 1), 10000);
    const safeLimit = Math.min(Math.max(limit, 1), 100);
    const [config, profile, unbilled, weekly, recentUnbilled, total, transactions] = await Promise.all([
      this.db.platformServiceFeeConfig.findUniqueOrThrow({ where: { id: FEE_CONFIG_ID } }),
      this.db.businessProfile.findUniqueOrThrow({
        where: { id: businessProfileId },
        select: {
          serviceWalletBalanceTzs: true,
          owner: { select: { role: true } },
        },
      }),
      this.db.merchantServiceFeeEntry.aggregate({
        where: { businessProfileId, settlementStatus: 'UNBILLED' },
        _sum: { totalFeeTzs: true },
        _count: true,
      }),
      this.db.merchantServiceFeeEntry.groupBy({
        by: ['billingWeekKey'],
        where: { businessProfileId, settlementStatus: 'UNBILLED' },
        _sum: { totalFeeTzs: true, eligibleUnitCount: true },
        _count: true,
        orderBy: { billingWeekKey: 'asc' },
      }),
      this.db.merchantServiceFeeEntry.findMany({
        where: { businessProfileId, settlementStatus: 'UNBILLED' },
        orderBy: { createdAt: 'desc' },
        take: 50,
        select: {
          orderId: true,
          partySide: true,
          partyRole: true,
          billingWeekKey: true,
          eligibleUnitCount: true,
          totalFeeTzs: true,
          createdAt: true,
          order: { select: { orderRef: true, status: true } },
        },
      }),
      this.db.merchantWalletTransaction.count({ where: { businessProfileId } }),
      this.db.merchantWalletTransaction.findMany({
        where: { businessProfileId },
        orderBy: { createdAt: 'desc' },
        skip: (safePage - 1) * safeLimit,
        take: safeLimit,
      }),
    ]);

    const unbilledTotalTzs = unbilled._sum.totalFeeTzs ?? 0n;
    const ownerRole = profile.owner.role;
    const isApplicableToMe =
      config.isEnabled &&
      ((config.isSellerFeeEnabled && config.sellerTargetRoles.includes(ownerRole)) ||
        (config.isBuyerFeeEnabled && config.buyerTargetRoles.includes(ownerRole)));
    return {
      isApplicableToMe,
      serviceWalletBalanceTzs: profile.serviceWalletBalanceTzs,
      unbilledTotalTzs,
      unbilledFeesTzs: unbilledTotalTzs,
      unbilledOrderCount: unbilled._count,
      weeklyBreakdown: weekly.map((row) => ({
        billingWeekKey: row.billingWeekKey,
        eligibleUnitCount: row._sum.eligibleUnitCount ?? 0,
        totalFeeTzs: row._sum.totalFeeTzs ?? 0n,
        entryCount: row._count,
      })),
      recentUnbilledOrders: recentUnbilled,
      config: {
        isEnabled: config.isEnabled,
        feePerUnitTzs: config.feePerUnitTzs,
        sellerFeePerUnitTzs: config.sellerFeePerUnitTzs,
        buyerFeePerUnitTzs: config.buyerFeePerUnitTzs,
        minPaymentThresholdTzs: config.minPaymentThresholdTzs,
        passThroughGatewayFee: config.passThroughGatewayFee,
        gatewayFeeBps: config.gatewayFeeBps,
        eligibleUnitCodes: config.eligibleUnitCodes,
      },
      transactions,
      page: safePage,
      limit: safeLimit,
      total,
    };
  }

  async checkout(businessProfileId: string, dto: WalletCheckoutDto) {
    const baseAmountTzs = BigInt(dto.baseAmountTzs);
    if (baseAmountTzs <= 0n) {
      throw new BadRequestException('Base amount must be greater than zero.');
    }

    const walletTx = await this.db.runInTransaction('ReadCommitted', async (tx) => {
      const config = await tx.platformServiceFeeConfig.findUniqueOrThrow({
        where: { id: FEE_CONFIG_ID },
      });
      if (baseAmountTzs < config.minPaymentThresholdTzs) {
        throw new BadRequestException(
          `Minimum MNO checkout is TZS ${config.minPaymentThresholdTzs.toString()}.`,
        );
      }

      let sponsorshipId: string | undefined;
      let boostMetadata: Record<string, unknown> = {};
      if (isBoostPurpose(dto.purpose)) {
        const boost = await tx.platformBoostConfig.findUniqueOrThrow({
          where: { id: BOOST_CONFIG_ID },
        });
        if (!boost.isSponsoredBoostEnabled) {
          throw new BadRequestException('Sponsored Boost is disabled.');
        }

        let durationDays: number;
        let boostMultiplier: number;
        if (dto.planId) {
          const plan = await tx.platformSponsorshipPlan.findUnique({
            where: { id: dto.planId },
          });
          if (!plan || !plan.isActive) {
            throw new BadRequestException('Sponsorship plan is not available.');
          }
          if (baseAmountTzs !== plan.priceTzs) {
            throw new BadRequestException(`Plan price is TZS ${plan.priceTzs.toString()}.`);
          }
          const expectedPurpose = plan.durationDays >= 7 ? 'WEEKLY_BOOST' : 'DAILY_BOOST';
          if (dto.purpose !== expectedPurpose) {
            throw new BadRequestException(`Plan requires ${expectedPurpose}.`);
          }
          durationDays = plan.durationDays;
          boostMultiplier = plan.boostMultiplier;
          boostMetadata = {
            planId: plan.id,
            planCode: plan.code,
            planName: plan.name,
            planDurationDays: plan.durationDays,
          };
        } else {
          const weekly = dto.purpose === 'WEEKLY_BOOST';
          const price = weekly
            ? boost.weeklySponsorshipPriceTzs
            : boost.dailySponsorshipPriceTzs;
          if (baseAmountTzs < price) {
            throw new BadRequestException(`Boost payment must be at least TZS ${price.toString()}.`);
          }
          durationDays = weekly ? 7 : 1;
          boostMultiplier = weekly ? boost.weeklyBoostMultiplier : boost.dailyBoostMultiplier;
        }

        const now = new Date();
        const sponsorship = await tx.merchantSponsorship.create({ data: {
          businessProfileId,
          tierCode: dto.purpose,
          amountPaidTzs: baseAmountTzs,
          status: 'PENDING_PAYMENT',
          boostMultiplier,
          startsAt: now,
          expiresAt: new Date(now.getTime() + durationDays * 86400000),
        } });
        sponsorshipId = sponsorship.id;
      }

      let feeMetadata: Record<string, unknown> = {};
      if (dto.purpose === 'PAY_SINGLE_ORDER_FEE') {
        if (!dto.orderId) {
          throw new BadRequestException('orderId is required for instant single-order payment.');
        }
        const entry = await tx.merchantServiceFeeEntry.findFirst({
          where: {
            businessProfileId,
            orderId: dto.orderId,
            settlementStatus: 'UNBILLED',
            ...(dto.partySide ? { partySide: dto.partySide } : {}),
          },
        });
        if (!entry) {
          throw new BadRequestException('No unbilled fee found for that order.');
        }
        if (baseAmountTzs !== entry.totalFeeTzs) {
          throw new BadRequestException(`Single-order fee is TZS ${entry.totalFeeTzs.toString()}.`);
        }
        feeMetadata = {
          orderId: dto.orderId,
          partySide: entry.partySide,
          billingWeekKey: entry.billingWeekKey,
        };
      } else if (dto.purpose === 'SETTLE_WEEKLY_FEES' || dto.purpose === 'SETTLE_UNBILLED_FEES') {
        const weekFilter = dto.purpose === 'SETTLE_WEEKLY_FEES' && dto.billingWeekKey
          ? { billingWeekKey: dto.billingWeekKey }
          : {};
        const unbilled = await tx.merchantServiceFeeEntry.aggregate({
          where: { businessProfileId, settlementStatus: 'UNBILLED', ...weekFilter },
          _sum: { totalFeeTzs: true },
        });
        const due = unbilled._sum.totalFeeTzs ?? 0n;
        if (baseAmountTzs !== due) {
          const label = dto.billingWeekKey ? `for ${dto.billingWeekKey}` : 'outstanding';
          throw new BadRequestException(`Unbilled bill ${label} is TZS ${due.toString()}.`);
        }
        if (dto.billingWeekKey) feeMetadata = { billingWeekKey: dto.billingWeekKey };
      }

      const breakdown = grossUpAmount(
        baseAmountTzs,
        config.gatewayFeeBps,
        config.passThroughGatewayFee,
      );
      const txType =
        dto.purpose === 'PAY_SINGLE_ORDER_FEE'
          ? 'FEE_INSTANT_PAY'
          : dto.purpose === 'SETTLE_WEEKLY_FEES'
            ? 'FEE_WEEKLY_SETTLEMENT'
            : dto.purpose === 'SETTLE_UNBILLED_FEES'
              ? 'FEE_SETTLEMENT'
              : isBoostPurpose(dto.purpose)
                ? 'SPONSORED_BOOST'
                : 'TOP_UP';

      return tx.merchantWalletTransaction.create({ data: {
        businessProfileId,
        txRef: createWalletTxRef('EVP'),
        txType,
        purpose: dto.purpose,
        baseAmountTzs: breakdown.baseAmountTzs,
        gatewayFeeTzs: breakdown.gatewayFeeTzs,
        totalChargedTzs: breakdown.totalChargedTzs,
        mnoNetwork: dto.mnoNetwork,
        payerPhoneE164: dto.payerPhoneE164,
        status: 'PENDING',
        metadata: {
          purpose: dto.purpose,
          ...feeMetadata,
          ...boostMetadata,
          ...(sponsorshipId ? { sponsorshipId } : {}),
          gatewayFeeBps: config.gatewayFeeBps,
          passThroughGatewayFee: config.passThroughGatewayFee,
        },
      } });
    });

    try {
      const provider = await this.dispatchPayment(walletTx, dto);
      return { transaction: walletTx, provider };
    } catch (error) {
      await this.db.merchantWalletTransaction.update({
        where: { id: walletTx.id },
        data: { status: 'FAILED', metadata: {
          ...metadataRecord(walletTx.metadata),
          dispatchError: error instanceof Error ? error.message : 'Evpay dispatch failed',
        } },
      });
      throw error;
    }
  }

  private async dispatchPayment(
    walletTx: {
      id: string;
      txRef: string;
      totalChargedTzs: bigint;
      metadata: Prisma.JsonValue;
    },
    dto: WalletCheckoutDto,
  ) {
    if (!this.evpay.isConfigured) {
      this.logger.warn(
        `EvPay payment for ${walletTx.txRef} is simulated because live credentials are not configured.`,
      );
      return {
        mode: 'SIMULATED',
        status: 'PENDING',
        instruction: `Tuma TZS ${walletTx.totalChargedTzs.toString()} kutoka ${dto.payerPhoneE164} kwa EvPay. Malipo yatathibitishwa na webhook.`,
      };
    }

    const provider = await this.evpay.createMobileMoneyPayment({
      operator: toEvpayOperator(dto.mnoNetwork),
      amountTzs: walletTx.totalChargedTzs,
      product: `SokoKuu ${dto.purpose}`.slice(0, 128),
      payerAccountId: dto.payerPhoneE164.replace(/^\+/, ''),
      requestId: walletTx.txRef,
      idempotencyKey: walletTx.txRef,
      narrative: `SokoKuu ${dto.purpose} ${walletTx.txRef}`.slice(0, 256),
    });

    if (provider.transactionId) {
      try {
        await this.db.merchantWalletTransaction.update({
          where: { id: walletTx.id },
          data: {
            externalProviderRef: provider.transactionId,
            metadata: {
              ...metadataRecord(walletTx.metadata),
              providerRequestId: provider.requestId ?? walletTx.txRef,
              providerStatus: provider.status ?? 'PENDING',
            },
          },
        });
      } catch (error) {
        // The payment has already been accepted by EvPay. Do not mark the
        // checkout failed just because the local provider reference could not
        // be stored; the signed webhook remains the reconciliation path.
        this.logger.warn(
          `Could not store EvPay transaction reference for ${walletTx.txRef}: ${
            error instanceof Error ? error.message : 'unknown error'
          }`,
        );
      }
    }

    return {
      mode: 'LIVE',
      status: 'PENDING',
      providerRef: provider.transactionId ?? null,
      providerStatus: provider.status ?? 'PENDING',
    };
  }

  async handleWebhook(dto: EvpayWebhookDto, deliveryId?: string) {
    const providerStatus = stringField(dto.data.status)?.toUpperCase() ?? '';
    const terminalStatus = toTerminalWalletStatus(providerStatus);
    if (!terminalStatus) {
      // PENDING, PROCESSING, and ON-HOLD are not failures. Acknowledge the
      // event so EvPay does not retry it; the terminal event follows.
      return {
        received: true,
        ignored: true,
        reason: 'NON_TERMINAL',
        providerStatus,
      };
    }

    const txRef =
      stringField(dto.data.orderReference) ??
      stringField(dto.data.reference) ??
      stringField(dto.data.requestId) ??
      stringField(dto.data.customReference);
    const externalProviderRef =
      stringField(dto.data.id) ?? stringField(dto.data.transactionId);
    const references: Prisma.MerchantWalletTransactionWhereInput[] = [];
    if (txRef) references.push({ txRef });
    if (externalProviderRef) references.push({ externalProviderRef });
    if (!references.length) {
      return { received: true, ignored: true, reason: 'MISSING_REFERENCE' };
    }

    return this.db.runInTransaction('ReadCommitted', async (tx) => {
      const walletTx = await tx.merchantWalletTransaction.findFirst({ where: { OR: references } });
      if (!walletTx) {
        return { received: true, ignored: true, reason: 'UNKNOWN_TRANSACTION' };
      }

      const existingMetadata = metadataRecord(walletTx.metadata);
      if (deliveryId && stringField(existingMetadata.lastEvpayDeliveryId) === deliveryId) {
        return {
          received: true,
          ignored: true,
          reason: 'ALREADY_PROCESSED',
          transaction: walletTx,
        };
      }

      const completing = terminalStatus === 'COMPLETED';
      if (walletTx.status === 'COMPLETED' || walletTx.status === terminalStatus) {
        return {
          received: true,
          ignored: true,
          reason: walletTx.status === 'COMPLETED' ? 'ALREADY_SETTLED' : 'ALREADY_FAILED',
          transaction: walletTx,
        };
      }

      const now = new Date();
      const updated = await tx.merchantWalletTransaction.update({
        where: { id: walletTx.id },
        data: {
          status: terminalStatus,
          completedAt: completing ? now : null,
          externalProviderRef:
            externalProviderRef ?? walletTx.externalProviderRef ?? null,
          metadata: {
            ...existingMetadata,
            ...(deliveryId ? { lastEvpayDeliveryId: deliveryId } : {}),
            ...(externalProviderRef ? { providerRef: externalProviderRef } : {}),
            evpayEvent: dto.event,
            providerStatus,
          },
        },
      });

      let settledEntriesCount = 0;
      let sponsorshipId: string | null = null;
      if (completing) {
        if (walletTx.purpose === 'WALLET_TOPUP') {
          await tx.businessProfile.update({
            where: { id: walletTx.businessProfileId },
            data: { serviceWalletBalanceTzs: { increment: walletTx.baseAmountTzs } },
          });
        } else if (walletTx.purpose === 'SETTLE_UNBILLED_FEES') {
          // Legacy consolidated flow: preserve its exact idempotent behaviour.
          const settled = await tx.merchantServiceFeeEntry.updateMany({
            where: {
              businessProfileId: walletTx.businessProfileId,
              settlementStatus: 'UNBILLED',
            },
            data: { settlementStatus: 'PAID' },
          });
          settledEntriesCount = settled.count;
          await tx.merchantWalletTransaction.create({ data: {
            businessProfileId: walletTx.businessProfileId,
            txRef: `FEESET-${walletTx.txRef}`,
            txType: 'FEE_SETTLEMENT',
            purpose: 'SETTLE_UNBILLED_FEES',
            baseAmountTzs: walletTx.baseAmountTzs,
            gatewayFeeTzs: 0n,
            totalChargedTzs: walletTx.baseAmountTzs,
            status: 'COMPLETED',
            completedAt: now,
            metadata: { settlementOf: walletTx.txRef, settledEntriesCount },
          } });
        } else if (walletTx.purpose === 'PAY_SINGLE_ORDER_FEE' || walletTx.purpose === 'SETTLE_WEEKLY_FEES') {
          const metadata = metadataRecord(walletTx.metadata);
          const instant = walletTx.purpose === 'PAY_SINGLE_ORDER_FEE';
          const settledVia = instant ? 'EVPAY_INSTANT' : 'EVPAY_WEEKLY';
          const where: Prisma.MerchantServiceFeeEntryWhereInput = {
            businessProfileId: walletTx.businessProfileId,
            settlementStatus: 'UNBILLED',
          };
          const orderId = stringField(metadata.orderId);
          const partySide = stringField(metadata.partySide);
          const billingWeekKey = stringField(metadata.billingWeekKey);
          if (instant) {
            if (!orderId) {
              throw new BadRequestException('Instant fee settlement is missing its order reference.');
            }
            where.orderId = orderId;
            if (partySide) where.partySide = partySide;
          } else if (billingWeekKey) {
            where.billingWeekKey = billingWeekKey;
          }
          const settled = await tx.merchantServiceFeeEntry.updateMany({
            where,
            data: {
              settlementStatus: 'PAID',
              settledVia,
              walletTxId: walletTx.id,
              settledAt: now,
            },
          });
          settledEntriesCount = settled.count;
          await tx.merchantWalletTransaction.create({ data: {
            businessProfileId: walletTx.businessProfileId,
            txRef: `FEESET-${walletTx.txRef}`,
            txType: instant ? 'FEE_INSTANT_PAY' : 'FEE_WEEKLY_SETTLEMENT',
            purpose: walletTx.purpose,
            baseAmountTzs: walletTx.baseAmountTzs,
            gatewayFeeTzs: 0n,
            totalChargedTzs: walletTx.baseAmountTzs,
            status: 'COMPLETED',
            completedAt: now,
            metadata: {
              settlementOf: walletTx.txRef,
              settledEntriesCount,
              settledVia,
              ...(orderId ? { orderId } : {}),
              ...(billingWeekKey ? { billingWeekKey } : {}),
            },
          } });
        } else if (isBoostPurpose(walletTx.purpose)) {
          const metadata = metadataRecord(walletTx.metadata);
          if (typeof metadata.sponsorshipId === 'string') {
            sponsorshipId = metadata.sponsorshipId;
            await tx.merchantSponsorship.update({
              where: { id: sponsorshipId },
              data: { status: 'ACTIVE' },
            });
          }
        }
      }

      const eventType = !completing
        ? 'EVPAY_PAYMENT_FAILED'
        : walletTx.purpose === 'WALLET_TOPUP'
          ? 'EVPAY_WALLET_TOPUP_COMPLETED'
          : isFeeSettlementPurpose(walletTx.purpose)
            ? 'EVPAY_UNBILLED_FEES_SETTLED'
            : 'EVPAY_BOOST_PAYMENT_COMPLETED';
      const auditMetadata = metadataRecord(walletTx.metadata);
      const planId = stringField(auditMetadata.planId);
      const planCode = stringField(auditMetadata.planCode);
      await tx.financialAuditLog.create({ data: {
        sellerBusinessId: walletTx.businessProfileId,
        eventType,
        amountTzs: walletTx.baseAmountTzs,
        newState: terminalStatus,
        details: {
          txRef: walletTx.txRef,
          purpose: walletTx.purpose,
          mnoNetwork: walletTx.mnoNetwork,
          externalProviderRef: externalProviderRef ?? walletTx.externalProviderRef,
          evpayEvent: dto.event,
          evpayDeliveryId: deliveryId ?? null,
          providerStatus,
          settledEntriesCount,
          sponsorshipId,
          ...(planId ? { planId } : {}),
          ...(planCode ? { planCode } : {}),
        },
      } });

      return {
        received: true,
        ignored: false,
        status: terminalStatus,
        transaction: updated,
        settledEntriesCount,
        sponsorshipId,
      };
    });
  }

  /** Stores a signed delivery before handing its settlement to BullMQ. */
  async queueVerifiedWebhook(dto: EvpayWebhookDto, deliveryId?: string) {
    if (!this.bullmqService?.isEvpayEnabled()) {
      return this.handleWebhook(dto, deliveryId);
    }

    const deliveryKey = deliveryId?.slice(0, 128) ?? createHash('sha256')
      .update(JSON.stringify(dto))
      .digest('hex');
    const delivery = await this.db.evpayWebhookDelivery.upsert({
      where: { deliveryKey },
      create: {
        deliveryKey,
        payload: { webhook: dto as unknown as Prisma.InputJsonValue, deliveryId: deliveryId ?? null },
      },
      update: {},
      select: { id: true, status: true },
    });
    if (delivery.status === 'COMPLETED') {
      return { received: true, ignored: true, reason: 'ALREADY_PROCESSED' };
    }
    if (await this.bullmqService.enqueueEvpaySettlement(delivery.id)) {
      return { received: true, queued: true };
    }

    // Redis accelerates processing but is never a settlement dependency.
    return this.processQueuedWebhook(delivery.id);
  }

  async processQueuedWebhook(deliveryId: string) {
    const delivery = await this.db.evpayWebhookDelivery.findUnique({ where: { id: deliveryId } });
    if (!delivery || delivery.status === 'COMPLETED') return;

    const claimed = await this.db.evpayWebhookDelivery.updateMany({
      where: {
        id: deliveryId,
        OR: [
          { status: 'PENDING' },
          { status: 'FAILED' },
          { status: 'PROCESSING', updatedAt: { lte: new Date(Date.now() - 5 * 60 * 1000) } },
        ],
      },
      data: { status: 'PROCESSING', attemptCount: { increment: 1 }, lastError: null },
    });
    if (claimed.count === 0) return;

    try {
      const envelope = metadataRecord(delivery.payload);
      const webhook = envelope.webhook as unknown as EvpayWebhookDto;
      if (!webhook || typeof webhook !== 'object') throw new Error('EVPAY_DELIVERY_PAYLOAD_INVALID');
      const result = await this.handleWebhook(webhook, stringField(envelope.deliveryId));
      await this.db.evpayWebhookDelivery.update({
        where: { id: deliveryId },
        data: { status: 'COMPLETED', processedAt: new Date(), lastError: null },
      });
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'EVPAY_SETTLEMENT_FAILED';
      await this.db.evpayWebhookDelivery.update({
        where: { id: deliveryId },
        data: { status: 'FAILED', lastError: message },
      });
      throw error;
    }
  }
}
