import { Prisma } from '@prisma/client';

export const FEE_CONFIG_ID = '00000000-0000-4000-8000-000000000001';
export const BOOST_CONFIG_ID = '00000000-0000-4000-8000-000000000002';

/** Called only inside the transaction which changes an order to DELIVERED. */
export async function accrueServiceFee(tx: Prisma.TransactionClient, orderId: string, actorUserId: string) {
  const config = await tx.platformServiceFeeConfig.findUnique({ where: { id: FEE_CONFIG_ID } });
  if (!config?.isEnabled) return;
  const order = await tx.order.findUnique({
    where: { id: orderId },
    include: { seller: { include: { owner: { select: { role: true } } } }, items: true },
  });
  if (!order || order.status !== 'DELIVERED') return;
  const role = order.seller.owner.role;
  // Hard boundary: even a misconfigured role list must never turn retail/consumer sales into B2B fees.
  if (!['SUPPLIER', 'WHOLESALER'].includes(role) || !config.applicableRoles.includes(role)) return;
  const count = order.items.filter(i => config.eligibleUnitCodes.includes(i.unitType))
    .reduce((sum, i) => sum + i.quantity, 0);
  if (!count) return;
  const totalFeeTzs = BigInt(count) * config.feePerUnitTzs;
  // ON CONFLICT DO NOTHING avoids poisoning the enclosing PostgreSQL transaction.
  const inserted = await tx.merchantServiceFeeEntry.createMany({
    data: [{ businessProfileId: order.sellerBusinessId, orderId, sellerRole: role,
      eligibleUnitCount: count, ratePerUnitTzs: config.feePerUnitTzs, totalFeeTzs }],
    skipDuplicates: true,
  });
  if (!inserted.count) return;

  // Conditional decrement is the wallet lock: it succeeds only when the whole
  // fee is covered, so a concurrent delivery can never overdraw the wallet.
  const deducted = await tx.businessProfile.updateMany({
    where: {
      id: order.sellerBusinessId,
      serviceWalletBalanceTzs: { gte: totalFeeTzs },
    },
    data: { serviceWalletBalanceTzs: { decrement: totalFeeTzs } },
  });
  const settledFromWallet = deducted.count > 0;

  if (settledFromWallet) {
    await tx.merchantWalletTransaction.create({ data: {
      businessProfileId: order.sellerBusinessId,
      txRef: `FEE-${orderId}`,
      txType: 'FEE_DEDUCTION',
      purpose: 'SETTLE_UNBILLED_FEES',
      baseAmountTzs: totalFeeTzs,
      gatewayFeeTzs: 0n,
      totalChargedTzs: totalFeeTzs,
      status: 'COMPLETED',
      completedAt: new Date(),
      metadata: {
        orderId,
        eligibleUnitCount: count,
        ratePerUnitTzs: config.feePerUnitTzs.toString(),
        settlementStatus: 'PAID',
      },
    } });
    await tx.merchantServiceFeeEntry.updateMany({
      where: {
        businessProfileId: order.sellerBusinessId,
        orderId,
        settlementStatus: 'UNBILLED',
      },
      data: { settlementStatus: 'PAID' },
    });
  }

  await tx.financialAuditLog.create({ data: {
    actorUserId, sellerBusinessId: order.sellerBusinessId, orderId,
    eventType: 'B2B_SERVICE_FEE_ACCRUED', amountTzs: totalFeeTzs,
    details: {
      eligibleUnitCount: count,
      ratePerUnitTzs: config.feePerUnitTzs.toString(),
      settlementStatus: settledFromWallet ? 'PAID' : 'UNBILLED',
    },
  } });
}
