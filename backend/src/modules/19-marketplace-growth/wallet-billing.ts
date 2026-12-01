import { randomBytes } from 'crypto';
import { BadRequestException } from '@nestjs/common';

export const MNO_NETWORKS = ['MPESA', 'MIXX', 'AIRTEL', 'HALOPESA'] as const;
export const WALLET_PURPOSES = [
  'WALLET_TOPUP',
  'PAY_SINGLE_ORDER_FEE',
  'SETTLE_UNBILLED_FEES',
  'SETTLE_WEEKLY_FEES',
  'DAILY_BOOST',
  'WEEKLY_BOOST',
] as const;

export type WalletPurpose = (typeof WALLET_PURPOSES)[number];
export type MnoNetwork = (typeof MNO_NETWORKS)[number];
export type EvpayOperator = 'TigoPesa' | 'AirtelMoney' | 'HaloPesa' | 'Mpesa';
export type EvpayTerminalStatus = 'COMPLETED' | 'FAILED';

/**
 * SokoKuu stores the network in its own short code; EvPay expects the
 * documented mobile-money operator names on the wire.
 */
export function toEvpayOperator(network: string): EvpayOperator {
  switch (network.toUpperCase()) {
    case 'MPESA':
      return 'Mpesa';
    case 'MIXX':
      return 'TigoPesa';
    case 'AIRTEL':
      return 'AirtelMoney';
    case 'HALOPESA':
      return 'HaloPesa';
    default:
      throw new BadRequestException(`Unsupported mobile-money network: ${network}`);
  }
}

/**
 * Maps the EvPay webhook status to SokoKuu's terminal wallet status.
 * Non-terminal statuses return null so callbacks such as PENDING,
 * PROCESSING, and ON-HOLD never mark a payment as failed.
 */
export function toTerminalWalletStatus(status: string): EvpayTerminalStatus | null {
  switch (status.toUpperCase()) {
    case 'SUCCESS':
    case 'SETTLED':
      return 'COMPLETED';
    case 'FAILED':
    case 'REFUNDED':
    case 'REVERSED':
      return 'FAILED';
    default:
      return null;
  }
}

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

export function isWeeklyFeePurpose(
  purpose: string,
): purpose is 'SETTLE_WEEKLY_FEES' | 'SETTLE_UNBILLED_FEES' {
  return purpose === 'SETTLE_WEEKLY_FEES' || purpose === 'SETTLE_UNBILLED_FEES';
}

export function isFeeSettlementPurpose(
  purpose: string,
): purpose is 'PAY_SINGLE_ORDER_FEE' | 'SETTLE_WEEKLY_FEES' | 'SETTLE_UNBILLED_FEES' {
  return (
    purpose === 'PAY_SINGLE_ORDER_FEE' ||
    purpose === 'SETTLE_WEEKLY_FEES' ||
    purpose === 'SETTLE_UNBILLED_FEES'
  );
}
