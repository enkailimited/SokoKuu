import { randomBytes } from 'crypto';
import { BadRequestException } from '@nestjs/common';

export const MNO_NETWORKS = ['MPESA', 'MIXX', 'AIRTEL', 'HALOPESA'] as const;
export const WALLET_PURPOSES = [
  'WALLET_TOPUP',
  'SETTLE_UNBILLED_FEES',
  'DAILY_BOOST',
  'WEEKLY_BOOST',
] as const;

export type WalletPurpose = (typeof WALLET_PURPOSES)[number];
export type MnoNetwork = (typeof MNO_NETWORKS)[number];

/**
 * Exact integer equivalent of Math.ceil(baseAmountTzs / (1 - gatewayFeeBps / 10000)).
 * Integer-only math keeps whole-TZS precision at any amount.
 */
export function grossUpAmount(
  baseAmountTzs: bigint,
  gatewayFeeBps: number,
  passThroughGatewayFee: boolean,
): { baseAmountTzs: bigint; gatewayFeeTzs: bigint; totalChargedTzs: bigint } {
  if (baseAmountTzs < 0n) {
    throw new BadRequestException('Amount must not be negative.');
  }
  if (!passThroughGatewayFee || gatewayFeeBps === 0) {
    return {
      baseAmountTzs,
      gatewayFeeTzs: 0n,
      totalChargedTzs: baseAmountTzs,
    };
  }
  if (gatewayFeeBps < 0 || gatewayFeeBps >= 10000) {
    throw new BadRequestException('gatewayFeeBps must be between 0 and 9999.');
  }
  const denominator = BigInt(10000 - gatewayFeeBps);
  const totalChargedTzs = (baseAmountTzs * 10000n + denominator - 1n) / denominator;
  return {
    baseAmountTzs,
    gatewayFeeTzs: totalChargedTzs - baseAmountTzs,
    totalChargedTzs,
  };
}

export function createWalletTxRef(prefix: 'EVP' | 'ADM' | 'FEE'): string {
  const day = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  return `${prefix}-${day}-${randomBytes(5).toString('hex').toUpperCase()}`;
}

export function isBoostPurpose(purpose: string): purpose is 'DAILY_BOOST' | 'WEEKLY_BOOST' {
  return purpose === 'DAILY_BOOST' || purpose === 'WEEKLY_BOOST';
}
