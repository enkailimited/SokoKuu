import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '@database/prisma.service';
import { isoWeekKey } from './service-fee';

export type FinanceSummary = {
  totalRevenueTzs: string;
  serviceFeeRevenueTzs: string;
  paidServiceFeeTzs: string;
  outstandingServiceFeeTzs: string;
  boostRevenueTzs: string;
  gatewayFeesTzs: string;
  walletTopupsTzs: string;
  serviceFeeEntryCount: number;
  activeSponsorshipCount: number;
  walletTransactionCount: number;
};

export type FinanceWeekRow = {
  week: string;
  serviceFeeTzs: string;
  boostTzs: string;
  totalTzs: string;
};

export type FinanceRoleRow = {
  role: string;
  amountTzs: string;
  entryCount: number;
};

export type FinanceMerchantRow = {
  businessProfileId: string;
  businessName: string;
  smsShortCode: string;
  serviceFeeTzs: string;
  boostTzs: string;
  totalTzs: string;
};

export type FinanceMerchantOption = {
  id: string;
  businessName: string;
  smsShortCode: string;
};

export type FinanceOverviewResponse = {
  summary: FinanceSummary;
  revenueByWeek: FinanceWeekRow[];
  revenueByRole: FinanceRoleRow[];
  topMerchants: FinanceMerchantRow[];
  merchants: FinanceMerchantOption[];
  generatedAt: string;
};

export type FinanceIncomeItem = {
  id: string;
  source: 'SERVICE_FEE' | 'BOOST';
  subType: string;
  label: string;
  merchantName: string;
  merchantCode: string | null;
  amountTzs: string;
  status: string;
  occurredAt: string;
  reference: string | null;
  orderRef: string | null;
  details: string | null;
};

export type FinanceIncomeResponse = {
  items: FinanceIncomeItem[];
  total: number;
  page: number;
  limit: number;
};

export type AdminWalletTransactionItem = {
  id: string;
  businessProfileId: string;
  merchantName: string;
  merchantCode: string | null;
  txRef: string;
  txType: string;
  purpose: string;
  baseAmountTzs: string;
  gatewayFeeTzs: string;
  totalChargedTzs: string;
  mnoNetwork: string | null;
  payerPhoneE164: string | null;
  status: string;
  externalProviderRef: string | null;
  createdAt: string;
  completedAt: string | null;
};

export type AdminWalletTransactionsResponse = {
  items: AdminWalletTransactionItem[];
  total: number;
  page: number;
  limit: number;
};

const asBigInt = (value: bigint | null | undefined): bigint => value ?? 0n;

@Injectable()
export class PlatformFinanceService {
  constructor(private readonly db: PrismaService) {}

  async overview(): Promise<FinanceOverviewResponse> {
    const [feeAggregate, paidAggregate, feeByWeek, feeByRole, feeByMerchant, sponsorships, walletAggregate, merchants] =
      await Promise.all([
        this.db.merchantServiceFeeEntry.aggregate({
          _sum: { totalFeeTzs: true },
          _count: true,
        }),
        this.db.merchantServiceFeeEntry.aggregate({
          where: { settlementStatus: 'PAID' },
          _sum: { totalFeeTzs: true },
        }),
        this.db.merchantServiceFeeEntry.groupBy({
          by: ['billingWeekKey'],
          _sum: { totalFeeTzs: true },
          orderBy: { billingWeekKey: 'desc' },
          take: 26,
        }),
        this.db.merchantServiceFeeEntry.groupBy({
          by: ['partyRole'],
          _sum: { totalFeeTzs: true },
          _count: true,
        }),
        this.db.merchantServiceFeeEntry.groupBy({
          by: ['businessProfileId'],
          _sum: { totalFeeTzs: true },
          orderBy: { _sum: { totalFeeTzs: 'desc' } },
          take: 20,
        }),
        this.db.merchantSponsorship.findMany({
          where: { amountPaidTzs: { gt: 0n }, status: { in: ['ACTIVE', 'EXPIRED'] } },
          select: {
            businessProfileId: true,
            amountPaidTzs: true,
            status: true,
            startsAt: true,
          },
          take: 2000,
        }),
        this.db.merchantWalletTransaction.aggregate({
          where: { status: 'COMPLETED' },
          _sum: { gatewayFeeTzs: true, baseAmountTzs: true },
          _count: true,
        }),
        this.db.businessProfile.findMany({
          where: { accountStatus: 'ACTIVE', owner: { isActive: true } },
          select: { id: true, businessName: true, smsShortCode: true },
          orderBy: { businessName: 'asc' },
          take: 500,
        }),
      ]);

    const serviceFeeRevenue = asBigInt(feeAggregate._sum.totalFeeTzs);
    const paidServiceFees = asBigInt(paidAggregate._sum.totalFeeTzs);
    const boostRevenue = sponsorships.reduce(
      (sum, sponsorship) => sum + asBigInt(sponsorship.amountPaidTzs),
      0n,
    );

    const weekMap = new Map<string, { serviceFeeTzs: bigint; boostTzs: bigint }>();
    for (const row of feeByWeek) {
      const entry = weekMap.get(row.billingWeekKey) ?? { serviceFeeTzs: 0n, boostTzs: 0n };
      entry.serviceFeeTzs = asBigInt(row._sum.totalFeeTzs);
      weekMap.set(row.billingWeekKey, entry);
    }
    for (const sponsorship of sponsorships) {
      const week = isoWeekKey(sponsorship.startsAt);
      const entry = weekMap.get(week) ?? { serviceFeeTzs: 0n, boostTzs: 0n };
      entry.boostTzs += asBigInt(sponsorship.amountPaidTzs);
      weekMap.set(week, entry);
    }
    const revenueByWeek: FinanceWeekRow[] = [...weekMap.entries()]
      .map(([week, values]) => ({
        week,
        serviceFeeTzs: values.serviceFeeTzs.toString(),
        boostTzs: values.boostTzs.toString(),
        totalTzs: (values.serviceFeeTzs + values.boostTzs).toString(),
      }))
      .sort((a, b) => b.week.localeCompare(a.week));

    const boostByMerchant = new Map<string, bigint>();
    for (const sponsorship of sponsorships) {
      const current = boostByMerchant.get(sponsorship.businessProfileId) ?? 0n;
      boostByMerchant.set(
        sponsorship.businessProfileId,
        current + asBigInt(sponsorship.amountPaidTzs),
      );
    }
    const merchantIds = [
      ...new Set([
        ...feeByMerchant.map((row) => row.businessProfileId),
        ...boostByMerchant.keys(),
      ]),
    ];
    const profileRows = merchantIds.length
      ? await this.db.businessProfile.findMany({
          where: { id: { in: merchantIds } },
          select: { id: true, businessName: true, smsShortCode: true },
        })
      : [];
    const profiles = new Map(profileRows.map((profile) => [profile.id, profile]));

    const topMerchants: FinanceMerchantRow[] = merchantIds
      .map((id) => {
        const feeRow = feeByMerchant.find((row) => row.businessProfileId === id);
        const serviceFeeTzs = asBigInt(feeRow?._sum.totalFeeTzs);
        const boostTzs = boostByMerchant.get(id) ?? 0n;
        return {
          businessProfileId: id,
          businessName: profiles.get(id)?.businessName ?? 'Unknown Merchant',
          smsShortCode: profiles.get(id)?.smsShortCode ?? '—',
          serviceFeeTzs: serviceFeeTzs.toString(),
          boostTzs: boostTzs.toString(),
          totalTzs: (serviceFeeTzs + boostTzs).toString(),
        };
      })
      .sort((a, b) => Number(BigInt(b.totalTzs) - BigInt(a.totalTzs)))
      .slice(0, 10);

    return {
      summary: {
        totalRevenueTzs: (serviceFeeRevenue + boostRevenue).toString(),
        serviceFeeRevenueTzs: serviceFeeRevenue.toString(),
        paidServiceFeeTzs: paidServiceFees.toString(),
        outstandingServiceFeeTzs: (serviceFeeRevenue - paidServiceFees).toString(),
        boostRevenueTzs: boostRevenue.toString(),
        gatewayFeesTzs: asBigInt(walletAggregate._sum.gatewayFeeTzs).toString(),
        walletTopupsTzs: asBigInt(walletAggregate._sum.baseAmountTzs).toString(),
        serviceFeeEntryCount: feeAggregate._count,
        activeSponsorshipCount: sponsorships.filter((row) => row.status === 'ACTIVE').length,
        walletTransactionCount: walletAggregate._count,
      },
      revenueByWeek,
      revenueByRole: feeByRole.map((row) => ({
        role: row.partyRole,
        amountTzs: asBigInt(row._sum.totalFeeTzs).toString(),
        entryCount: row._count,
      })),
      topMerchants,
      merchants: merchants.map((profile) => ({
        id: profile.id,
        businessName: profile.businessName,
        smsShortCode: profile.smsShortCode,
      })),
      generatedAt: new Date().toISOString(),
    };
  }

  async income(input: {
    page?: number;
    limit?: number;
    source?: string;
    status?: string;
  }): Promise<FinanceIncomeResponse> {
    const page = Math.min(Math.max(input.page ?? 1, 1), 10000);
    const limit = Math.min(Math.max(input.limit ?? 20, 1), 100);
    const source = input.source === 'SERVICE_FEE' || input.source === 'BOOST' ? input.source : 'ALL';
    const status = input.status?.trim() || '';
    const feeFilter = source === 'BOOST'
      ? Prisma.sql`WHERE FALSE`
      : status
        ? Prisma.sql`WHERE e.settlement_status = ${status}`
        : Prisma.empty;
    const boostFilter = source === 'SERVICE_FEE'
      ? Prisma.sql`WHERE FALSE`
      : status
        ? Prisma.sql`WHERE s.amount_paid_tzs > 0 AND s.status = ${status}`
        : Prisma.sql`WHERE s.amount_paid_tzs > 0`;
    const feed = Prisma.sql`
      WITH income AS (
        SELECT e.id::text AS id, 'SERVICE_FEE'::text AS source,
          e.party_side AS "subType", 'Service fee'::text AS label,
          b.business_name AS "merchantName", b.sms_short_code AS "merchantCode",
          e.total_fee_tzs::text AS "amountTzs", e.settlement_status AS status,
          e.created_at AS "occurredAt", e.billing_week_key AS reference,
          o.order_ref AS "orderRef", NULL::text AS details
        FROM merchant_service_fee_entries e
        JOIN business_profiles b ON b.id = e.business_profile_id
        JOIN orders o ON o.id = e.order_id
        ${feeFilter}
        UNION ALL
        SELECT s.id::text AS id, 'BOOST'::text AS source,
          s.tier_code AS "subType", 'Sponsored boost'::text AS label,
          b.business_name AS "merchantName", b.sms_short_code AS "merchantCode",
          s.amount_paid_tzs::text AS "amountTzs", s.status AS status,
          s.starts_at AS "occurredAt", upper(left(s.id::text, 8)) AS reference,
          NULL::text AS "orderRef", NULL::text AS details
        FROM merchant_sponsorships s
        JOIN business_profiles b ON b.id = s.business_profile_id
        ${boostFilter}
      )
    `;
    type IncomeRow = Omit<FinanceIncomeItem, 'source' | 'occurredAt'> & {
      source: string;
      occurredAt: Date;
    };
    const offset = (page - 1) * limit;
    const [rows, countRows] = await Promise.all([
      this.db.$queryRaw<IncomeRow[]>(Prisma.sql`${feed}
        SELECT * FROM income ORDER BY "occurredAt" DESC, id DESC OFFSET ${offset} LIMIT ${limit}`),
      this.db.$queryRaw<Array<{ total: bigint }>>(Prisma.sql`${feed} SELECT COUNT(*)::bigint AS total FROM income`),
    ]);
    const items: FinanceIncomeItem[] = rows.map((row) => ({
      ...row,
      source: row.source as FinanceIncomeItem['source'],
      occurredAt: row.occurredAt.toISOString(),
    }));

    return {
      items,
      total: Number(countRows[0]?.total ?? 0n),
      page,
      limit,
    };
  }

  /** Read-only Super Admin view of every Merchant wallet transaction. */
  async walletTransactions(input: {
    page?: number;
    limit?: number;
    status?: string;
    businessId?: string;
  }): Promise<AdminWalletTransactionsResponse> {
    const page = Math.min(Math.max(input.page ?? 1, 1), 10000);
    const limit = Math.min(Math.max(input.limit ?? 20, 1), 100);
    const status = input.status?.trim() || '';
    const businessId = input.businessId?.trim() || '';
    const where: Prisma.MerchantWalletTransactionWhereInput = {
      ...(status ? { status } : {}),
      ...(businessId ? { businessProfileId: businessId } : {}),
    };
    const offset = (page - 1) * limit;
    const [rows, total] = await Promise.all([
      this.db.merchantWalletTransaction.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: offset,
        take: limit,
        include: { merchant: { select: { businessName: true, smsShortCode: true } } },
      }),
      this.db.merchantWalletTransaction.count({ where }),
    ]);

    return {
      items: rows.map((row) => ({
        id: row.id,
        businessProfileId: row.businessProfileId,
        merchantName: row.merchant.businessName,
        merchantCode: row.merchant.smsShortCode,
        txRef: row.txRef,
        txType: row.txType,
        purpose: row.purpose,
        baseAmountTzs: row.baseAmountTzs.toString(),
        gatewayFeeTzs: row.gatewayFeeTzs.toString(),
        totalChargedTzs: row.totalChargedTzs.toString(),
        mnoNetwork: row.mnoNetwork,
        payerPhoneE164: row.payerPhoneE164,
        status: row.status,
        externalProviderRef: row.externalProviderRef,
        createdAt: row.createdAt.toISOString(),
        completedAt: row.completedAt?.toISOString() ?? null,
      })),
      total,
      page,
      limit,
    };
  }
}
