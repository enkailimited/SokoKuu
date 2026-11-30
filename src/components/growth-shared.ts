export const growthInput = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm';
export const growthButton = 'rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50';
export const growthCard = 'rounded-2xl border border-slate-200 bg-white p-5 space-y-4';
export function growthError(error: unknown) { return error instanceof Error ? error.message : 'Imeshindikana. Jaribu tena / Please try again.'; }
export function tzs(value: string | undefined) { return `${BigInt(value || '0').toLocaleString()} TZS`; }
export interface FeeConfig { isEnabled: boolean; feePerUnitTzs: string; minPaymentThresholdTzs: string; passThroughGatewayFee: boolean; gatewayFeeBps: number; applicableRoles: string[]; eligibleUnitCodes: string[] }
export interface WalletSummary {
  serviceWalletBalanceTzs: string;
  unbilledFeesTzs: string;
  unbilledOrderCount: number;
  config: Pick<FeeConfig, 'isEnabled' | 'feePerUnitTzs' | 'minPaymentThresholdTzs' | 'passThroughGatewayFee' | 'gatewayFeeBps'>;
  transactions: WalletTransaction[];
  page: number;
  limit: number;
  total: number;
}
export interface WalletTransaction {
  id: string;
  txRef: string;
  txType: 'TOP_UP' | 'FEE_DEDUCTION' | 'FEE_SETTLEMENT' | 'SPONSORED_BOOST' | 'ADMIN_CREDIT';
  purpose: 'WALLET_TOPUP' | 'SETTLE_UNBILLED_FEES' | 'DAILY_BOOST' | 'WEEKLY_BOOST';
  baseAmountTzs: string;
  gatewayFeeTzs: string;
  totalChargedTzs: string;
  mnoNetwork: string | null;
  status: 'PENDING' | 'COMPLETED' | 'FAILED';
  createdAt: string;
  completedAt: string | null;
  metadata?: Record<string, unknown>;
}
export interface BoostConfig { isSponsoredBoostEnabled: boolean; organicVelocityWeight: number; proximityWeight: number; sponsoredBoostWeight: number; dailySponsorshipPriceTzs: string; weeklySponsorshipPriceTzs: string; dailyBoostMultiplier: number; weeklyBoostMultiplier: number }
export interface Sponsorship { id: string; businessProfileId: string; tierCode: string; status: string; amountPaidTzs: string; startsAt: string; expiresAt: string; boostMultiplier: number; merchant?: { businessName: string } }
export interface SupportOrder { id: string; orderRef: string; status: string; buyerUserId: string; driverUserId: string | null; seller: { businessName: string; logoCdnUrl: string | null }; review: { id: string } | null }
export function openOrderHelp(orderId?: string) { window.dispatchEvent(new CustomEvent('sokokuu:help', { detail: { orderId } })); }
export const feedbackTags = [ ['COMPLETE','Mzigo Umetimia ✓','Complete goods ✓'], ['FAST','Kasi Nzuri ⚡','Fast service ⚡'], ['VALUE','Bei Nafuu','Good value'], ['COMMUNICATION','Mawasiliano Mazuri','Good communication'], ['LATE','Mzigo Umechelewa','Late delivery'], ['MISSING','Bidhaa Zimepungua','Missing goods'] ];
