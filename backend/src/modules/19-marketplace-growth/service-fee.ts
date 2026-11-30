import { Prisma } from '@prisma/client';

export const FEE_CONFIG_ID = '00000000-0000-4000-8000-000000000001';
export const BOOST_CONFIG_ID = '00000000-0000-4000-8000-000000000002';

/** ISO-8601 billing week key, e.g. 2026-W49. Whole-day UTC arithmetic avoids DST drift. */
export function isoWeekKey(date: Date): string {
  const day = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const isoDay = day.getUTCDay() || 7;
  day.setUTCDate(day.getUTCDate() + 4 - isoDay);
  const yearStart = new Date(Date.UTC(day.getUTCFullYear(), 0, 1));
  const week = Math.ceil((((day.getTime() - yearStart.getTime()) / 86_400_000) + 1) / 7);
  return `${day.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

type AccrualParty = {
  side: 'SELLER' | 'BUYER';
  businessProfileId: string;
  partyRole: string;
  ratePerUnitTzs: bigint;
  feeTzs: bigint;
};

/**
 * Called only inside the transaction which changes an order to DELIVERED.
 * Buyer receipt confirmation and seller delivery confirmation are both part of
 * that atomic consensus, so both ledger halves are written together.
 */
export async function accrueServiceFee(tx: Prisma.TransactionClient, orderId: string, actorUserId: string) {
  const config = await tx.platformServiceFeeConfig.findUnique({ where: { id: FEE_CONFIG_ID } });
  if (!config?.isEnabled) return;
  const order = await tx.order.findUnique({
    where: { id: orderId },
    include: {
      seller: { include: { owner: { select: { role: true } } } },
      buyer: { select: { role: true } },
      items: true,
    },
  });
  if (!order || order.status !== 'DELIVERED') return;

  const count = order.items
    .filter((item) => config.eligibleUnitCodes.includes(item.unitType))
    .reduce((sum, item) => sum + item.quantity, 0);
  if (count <= 0) return;

  // Legacy configs only had a single rate/role list. Fall back to them so the
  // engine keeps working before the incremental migration is applied.
  const legacyConfig = (config as any).sellerFeePerUnitTzs === undefined;
  const sellerRate = (config as any).sellerFeePerUnitTzs ?? config.feePerUnitTzs;
  const buyerRate = (config as any).buyerFeePerUnitTzs ?? config.feePerUnitTzs;
  const sellerRoles: string[] = (config as any).sellerTargetRoles ?? config.applicableRoles;
  const buyerRoles: string[] = (config as any).buyerTargetRoles ?? config.applicableRoles;
  const sellerEnabled = (config as any).isSellerFeeEnabled !== false;
  const buyerEnabled = (config as any).isBuyerFeeEnabled === true;

  const sellerRole = (order as any).seller?.owner?.role;
  if (!['SUPPLIER', 'WHOLESALER'].includes(sellerRole) || !sellerRoles.includes(sellerRole)) {
    // Hard boundary: retail dukas and consumers are always exempt.
    return;
  }

  const parties: AccrualParty[] = [];
  if (sellerEnabled) {
    parties.push({
      side: 'SELLER',
      businessProfileId: order.sellerBusinessId,
      partyRole: sellerRole,
      ratePerUnitTzs: sellerRate,
      feeTzs: BigInt(count) * sellerRate,
    });
  }

  const buyerRole = (order as any).buyer?.role;
  if (buyerEnabled && ['SUPPLIER', 'WHOLESALER'].includes(buyerRole) && buyerRoles.includes(buyerRole)) {
    const findBuyerMerchant = (tx.businessProfile as any)?.findFirst;
    const buyerMerchant = typeof findBuyerMerchant === 'function'
      ? await findBuyerMerchant.call(tx.businessProfile, {
          where: { ownerUserId: order.buyerUserId },
          select: { id: true },
        })
      : null;
    if (buyerMerchant) {
      parties.push({
        side: 'BUYER',
        businessProfileId: buyerMerchant.id,
        partyRole: buyerRole,
        ratePerUnitTzs: buyerRate,
        feeTzs: BigInt(count) * buyerRate,
      });
    }
  }
  if (parties.length === 0) return;

  const billingWeekKey = isoWeekKey((order as any).deliveredAt ?? new Date());
  // ON CONFLICT DO NOTHING avoids poisoning the enclosing PostgreSQL transaction.
  const inserted = await tx.merchantServiceFeeEntry.createMany({
    data: parties.map((party) => ({
      businessProfileId: party.businessProfileId,
      orderId,
      partySide: party.side,
      partyRole: party.partyRole,
      sellerRole,
      eligibleUnitCount: count,
      ratePerUnitTzs: party.ratePerUnitTzs,
      totalFeeTzs: party.feeTzs,
      billingWeekKey,
      settlementStatus: 'UNBILLED',
    })),
    skipDuplicates: true,
  });
  if (!inserted.count) return;

  for (const party of parties) {
    // Conditional decrement is the wallet lock: it succeeds only when the whole
    // fee is covered, so a concurrent delivery can never overdraw the wallet.
    const deducted = await tx.businessProfile.updateMany({
      where: {
        id: party.businessProfileId,
        serviceWalletBalanceTzs: { gte: party.feeTzs },
      },
      data: { serviceWalletBalanceTzs: { decrement: party.feeTzs } },
    });
    const settledFromWallet = deducted.count > 0;

    if (settledFromWallet) {
      const walletTx = await tx.merchantWalletTransaction.create({ data: {
        businessProfileId: party.businessProfileId,
        txRef: legacyConfig ? `FEE-${orderId}` : `FEE-${orderId}-${party.side}`,
        txType: legacyConfig ? 'FEE_DEDUCTION' : 'FEE_AUTO_DEDUCTION',
        purpose: legacyConfig ? 'SETTLE_UNBILLED_FEES' : 'SETTLE_WEEKLY_FEES',
        baseAmountTzs: party.feeTzs,
        gatewayFeeTzs: 0n,
        totalChargedTzs: party.feeTzs,
        status: 'COMPLETED',
        completedAt: new Date(),
        metadata: {
          orderId,
          partySide: party.side,
          billingWeekKey,
          eligibleUnitCount: count,
          ratePerUnitTzs: party.ratePerUnitTzs.toString(),
          settlementStatus: 'PAID',
        },
      } });
      await tx.merchantServiceFeeEntry.updateMany({
        where: {
          businessProfileId: party.businessProfileId,
          orderId,
          partySide: party.side,
          settlementStatus: 'UNBILLED',
        },
        data: legacyConfig
          ? { settlementStatus: 'PAID' }
          : {
              settlementStatus: 'PAID',
              settledVia: 'WALLET_AUTO',
              walletTxId: walletTx.id,
              settledAt: new Date(),
            },
      });
    }

    await tx.financialAuditLog.create({ data: {
      actorUserId,
      sellerBusinessId: party.businessProfileId,
      orderId,
      eventType: 'B2B_SERVICE_FEE_ACCRUED',
      amountTzs: party.feeTzs,
      details: {
        partySide: party.side,
        partyRole: party.partyRole,
        eligibleUnitCount: count,
        ratePerUnitTzs: party.ratePerUnitTzs.toString(),
        billingWeekKey,
        settlementStatus: settledFromWallet ? 'PAID' : 'UNBILLED',
      },
    } });
  }
}
