export const growthInput = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm';
export const growthButton = 'rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50';
export const growthCard = 'rounded-2xl border border-slate-200 bg-white p-5 space-y-4';
export function growthError(error: unknown) { return error instanceof Error ? error.message : 'Imeshindikana. Jaribu tena / Please try again.'; }
export function tzs(value: string | undefined) { return `${BigInt(value || '0').toLocaleString()} TZS`; }
export interface FeeConfig {
  isEnabled: boolean;
  isSellerFeeEnabled?: boolean;
  isBuyerFeeEnabled?: boolean;
  feePerUnitTzs: string;
  sellerFeePerUnitTzs?: string;
  buyerFeePerUnitTzs?: string;
  minPaymentThresholdTzs: string;
  passThroughGatewayFee: boolean;
  gatewayFeeBps: number;
  applicableRoles: string[];
  sellerTargetRoles?: string[];
  buyerTargetRoles?: string[];
  eligibleUnitCodes: string[];
}
export interface WeeklyFeeBreakdown {
  billingWeekKey: string;
  eligibleUnitCount: number;
  totalFeeTzs: string;
  entryCount: number;
}
export interface RecentUnbilledFee {
  orderId: string;
  partySide: string;
  partyRole: string;
  billingWeekKey: string;
  eligibleUnitCount: number;
  totalFeeTzs: string;
  createdAt: string;
  order: { orderRef: string; status: string };
}
export interface WalletSummary {
  isApplicableToMe: boolean;
  serviceWalletBalanceTzs: string;
  unbilledTotalTzs?: string;
  unbilledFeesTzs: string;
  unbilledOrderCount: number;
  weeklyBreakdown?: WeeklyFeeBreakdown[];
  recentUnbilledOrders?: RecentUnbilledFee[];
  config: Pick<FeeConfig, 'isEnabled' | 'feePerUnitTzs' | 'sellerFeePerUnitTzs' | 'buyerFeePerUnitTzs' | 'minPaymentThresholdTzs' | 'passThroughGatewayFee' | 'gatewayFeeBps'>;
  transactions: WalletTransaction[];
  page: number;
  limit: number;
  total: number;
}
export interface WalletTransaction {
  id: string;
  txRef: string;
  txType: 'TOP_UP' | 'FEE_DEDUCTION' | 'FEE_AUTO_DEDUCTION' | 'FEE_INSTANT_PAY' | 'FEE_SETTLEMENT' | 'FEE_WEEKLY_SETTLEMENT' | 'SPONSORED_BOOST' | 'ADMIN_CREDIT';
  purpose: 'WALLET_TOPUP' | 'PAY_SINGLE_ORDER_FEE' | 'SETTLE_UNBILLED_FEES' | 'SETTLE_WEEKLY_FEES' | 'DAILY_BOOST' | 'WEEKLY_BOOST';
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
export interface SponsorshipPlan {
  id: string;
  code: string;
  name: string;
  description: string | null;
  durationDays: number;
  priceTzs: string;
  boostMultiplier: number;
  isActive: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}
export interface MerchantMonetizationSummary {
  feeConfig: FeeConfig;
  boostConfig: BoostConfig;
  accruedTotalTzs: string;
  orderCount: number;
  sponsorships: Sponsorship[];
  plans: SponsorshipPlan[];
}
export interface Sponsorship { id: string; businessProfileId: string; tierCode: string; status: string; amountPaidTzs: string; startsAt: string; expiresAt: string; boostMultiplier: number; merchant?: { businessName: string } }
export interface SupportOrder { id: string; orderRef: string; status: string; buyerUserId: string; driverUserId: string | null; seller: { businessName: string; logoCdnUrl: string | null }; review: { id: string } | null }

export interface DeliveryZone {
  id: string;
  code: string;
  name: string;
  country: string;
  region: string;
  district: string | null;
  centerLatitude: number;
  centerLongitude: number;
  radiusKm: number;
  coveredWards: string[];
  coveredStreets: string[];
  geoEstimateSource: 'MANUAL' | 'TANZANIA_LOOKUP';
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}
export interface FleetDriver {
  id: string;
  businessProfileId: string;
  driverUserId: string;
  vehicleType: string;
  maxCartonCapacity: number;
  plateNumber: string | null;
  fleetStatus: string;
  isDriverOnline: boolean;
  activeBatchCount: number;
  lastDispatchedAt: string | null;
  driver: { id: string; fullName: string; phoneE164: string; isActive: boolean };
}
export interface FleetSummary {
  drivers: FleetDriver[];
  vehicleCapacityPresets: Record<string, number>;
  defaultUnassignedBatchMaxCartons: number;
}
export interface DeliveryBatch {
  id: string;
  batchCode: string;
  sellerBusinessId: string;
  zoneWard: string;
  scheduledDate: string;
  status: string;
  deliveryZone: { id: string; code: string; name: string } | null;
  assignedDriver: { id: string; fullName: string; phoneE164: string } | null;
  autoCreated: boolean;
  totalOrdersCount: number;
  totalCartonsCount: number;
  maxCartonLimit: number;
  totalValueTzs: string;
  recommendedVehicleType: string | null;
  queuePosition: number;
  assignedDriverIds: string[];
}
export interface RankedDriver {
  rank: number;
  driverUserId: string;
  driverName: string;
  phoneE164: string;
  vehicleType: string;
  maxCartonCapacity: number;
  plateNumber: string | null;
  activeBatchCount: number;
  lastDispatchedAt: string | null;
  distanceKm: number | null;
  suitable: boolean;
}
export interface DriverQueue {
  batchId: string;
  batchCode: string;
  requiredCartons: number;
  queuePosition: number;
  eligibleDriverCount: number;
  ranked: RankedDriver[];
  suggestedSplit: Array<{
    driverUserId: string;
    driverName: string;
    vehicleType: string;
    maxCartonCapacity: number;
    assignedCartons: number;
    orderIds: string[];
  }>;
}
export function openOrderHelp(orderId?: string) { window.dispatchEvent(new CustomEvent('sokokuu:help', { detail: { orderId } })); }
export const feedbackTags = [ ['COMPLETE','Mzigo Umetimia ✓','Complete goods ✓'], ['FAST','Kasi Nzuri ⚡','Fast service ⚡'], ['VALUE','Bei Nafuu','Good value'], ['COMMUNICATION','Mawasiliano Mazuri','Good communication'], ['LATE','Mzigo Umechelewa','Late delivery'], ['MISSING','Bidhaa Zimepungua','Missing goods'] ];
