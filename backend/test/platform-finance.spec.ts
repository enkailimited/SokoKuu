import './test-env.setup';
import { PlatformFinanceService } from '@modules/19-marketplace-growth/platform-finance.service';

const MERCHANT_1 = '30000000-0000-4000-8000-000000000001';
const MERCHANT_2 = '30000000-0000-4000-8000-000000000002';

describe('Platform finance overview', () => {
  function overviewService() {
    const feeAggregate = jest.fn(async (args: any) =>
      args?.where?.settlementStatus === 'PAID'
        ? { _sum: { totalFeeTzs: 70n } }
        : { _sum: { totalFeeTzs: 100n }, _count: 4 },
    );
    const feeGroupBy = jest.fn(async (args: any) => {
      if (args.by[0] === 'billingWeekKey') {
        return [
          { billingWeekKey: '2026-W49', _sum: { totalFeeTzs: 70n } },
          { billingWeekKey: '2026-W48', _sum: { totalFeeTzs: 30n } },
        ];
      }
      if (args.by[0] === 'partyRole') {
        return [
          { partyRole: 'SUPPLIER', _sum: { totalFeeTzs: 70n }, _count: 2 },
          { partyRole: 'WHOLESALER', _sum: { totalFeeTzs: 30n }, _count: 2 },
        ];
      }
      return [
        { businessProfileId: MERCHANT_1, _sum: { totalFeeTzs: 70n } },
        { businessProfileId: MERCHANT_2, _sum: { totalFeeTzs: 30n } },
      ];
    });
    const sponsorshipFindMany = jest.fn(async () => [
      {
        businessProfileId: MERCHANT_1,
        amountPaidTzs: 2000n,
        status: 'ACTIVE',
        startsAt: new Date('2026-11-30T09:00:00Z'),
      },
      {
        businessProfileId: MERCHANT_2,
        amountPaidTzs: 15000n,
        status: 'EXPIRED',
        startsAt: new Date('2026-11-25T09:00:00Z'),
      },
    ]);
    const walletAggregate = jest.fn(async () => ({
      _sum: { gatewayFeeTzs: 25n, baseAmountTzs: 50000n },
      _count: 3,
    }));
    const activeMerchants = [
      { id: MERCHANT_1, businessName: 'Duka Kivule', smsShortCode: 'DKV01' },
      { id: MERCHANT_2, businessName: 'Duka Magore', smsShortCode: 'DMG02' },
    ];
    const profileFindMany = jest.fn(async (args: any) =>
      args?.where?.accountStatus ? activeMerchants : activeMerchants,
    );

    const db = {
      merchantServiceFeeEntry: { aggregate: feeAggregate, groupBy: feeGroupBy },
      merchantSponsorship: { findMany: sponsorshipFindMany },
      merchantWalletTransaction: { aggregate: walletAggregate },
      businessProfile: { findMany: profileFindMany },
    } as unknown as ConstructorParameters<typeof PlatformFinanceService>[0];

    return {
      service: new PlatformFinanceService(db),
      feeAggregate,
      feeGroupBy,
      sponsorshipFindMany,
      walletAggregate,
      profileFindMany,
    };
  }

  it('tracks all platform revenue and keeps gateway fees informational', async () => {
    const { service, feeAggregate, sponsorshipFindMany } = overviewService();

    const result = await service.overview();

    expect(result.summary).toEqual(
      expect.objectContaining({
        totalRevenueTzs: '17100',
        serviceFeeRevenueTzs: '100',
        paidServiceFeeTzs: '70',
        outstandingServiceFeeTzs: '30',
        boostRevenueTzs: '17000',
        gatewayFeesTzs: '25',
        walletTopupsTzs: '50000',
        serviceFeeEntryCount: 4,
        activeSponsorshipCount: 1,
        walletTransactionCount: 3,
      }),
    );
    expect(feeAggregate).toHaveBeenCalledWith(expect.objectContaining({ where: { settlementStatus: 'PAID' } }));
    expect(sponsorshipFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          amountPaidTzs: { gt: 0n },
          status: { in: ['ACTIVE', 'EXPIRED'] },
        }),
      }),
    );
  });

  it('groups revenue by ISO week and ranks Merchants by total contribution', async () => {
    const { service } = overviewService();

    const result = await service.overview();

    expect(result.revenueByWeek).toEqual([
      { week: '2026-W49', serviceFeeTzs: '70', boostTzs: '2000', totalTzs: '2070' },
      { week: '2026-W48', serviceFeeTzs: '30', boostTzs: '15000', totalTzs: '15030' },
    ]);
    expect(result.revenueByRole).toEqual([
      { role: 'SUPPLIER', amountTzs: '70', entryCount: 2 },
      { role: 'WHOLESALER', amountTzs: '30', entryCount: 2 },
    ]);
    expect(result.topMerchants[0]).toEqual({
      businessProfileId: MERCHANT_2,
      businessName: 'Duka Magore',
      smsShortCode: 'DMG02',
      serviceFeeTzs: '30',
      boostTzs: '15000',
      totalTzs: '15030',
    });
    expect(result.merchants).toHaveLength(2);
  });
});

describe('Platform finance income list', () => {
  function incomeService() {
    const feeRows = [
      {
        id: 'fee-paid',
        partySide: 'SELLER',
        totalFeeTzs: 70n,
        settlementStatus: 'PAID',
        billingWeekKey: '2026-W49',
        createdAt: new Date('2026-11-30T09:00:00Z'),
        order: { orderRef: 'ORD-100' },
        merchant: { businessName: 'Duka Kivule', smsShortCode: 'DKV01' },
      },
      {
        id: 'fee-unbilled',
        partySide: 'BUYER',
        totalFeeTzs: 30n,
        settlementStatus: 'UNBILLED',
        billingWeekKey: '2026-W49',
        createdAt: new Date('2026-11-25T09:00:00Z'),
        order: { orderRef: 'ORD-090' },
        merchant: { businessName: 'Duka Magore', smsShortCode: 'DMG02' },
      },
    ];
    const boostRows = [
      {
        id: 'boost-active-0001',
        tierCode: 'DAILY_BOOST',
        amountPaidTzs: 2000n,
        status: 'ACTIVE',
        startsAt: new Date('2026-11-30T10:00:00Z'),
        createdAt: new Date('2026-11-29T10:00:00Z'),
        merchant: { businessName: 'Duka Kivule', smsShortCode: 'DKV01' },
      },
      {
        id: 'boost-expired-0001',
        tierCode: 'WEEKLY_BOOST',
        amountPaidTzs: 15000n,
        status: 'EXPIRED',
        startsAt: new Date('2026-11-24T10:00:00Z'),
        createdAt: new Date('2026-11-23T10:00:00Z'),
        merchant: { businessName: 'Duka Magore', smsShortCode: 'DMG02' },
      },
    ];
    const rawRows = [
      {
        id: 'boost-active-0001', source: 'BOOST', subType: 'DAILY_BOOST', label: 'Sponsored boost',
        merchantName: 'Duka Kivule', merchantCode: 'DKV01', amountTzs: '2000', status: 'ACTIVE',
        occurredAt: new Date('2026-11-30T10:00:00Z'), reference: 'BOOST-AC', orderRef: null, details: null,
      },
      {
        id: 'fee-paid', source: 'SERVICE_FEE', subType: 'SELLER', label: 'Service fee',
        merchantName: 'Duka Kivule', merchantCode: 'DKV01', amountTzs: '70', status: 'PAID',
        occurredAt: new Date('2026-11-30T09:00:00Z'), reference: '2026-W49', orderRef: 'ORD-100', details: null,
      },
      {
        id: 'fee-unbilled', source: 'SERVICE_FEE', subType: 'BUYER', label: 'Service fee',
        merchantName: 'Duka Magore', merchantCode: 'DMG02', amountTzs: '30', status: 'UNBILLED',
        occurredAt: new Date('2026-11-25T09:00:00Z'), reference: '2026-W49', orderRef: 'ORD-090', details: null,
      },
      {
        id: 'boost-expired-0001', source: 'BOOST', subType: 'WEEKLY_BOOST', label: 'Sponsored boost',
        merchantName: 'Duka Magore', merchantCode: 'DMG02', amountTzs: '15000', status: 'EXPIRED',
        occurredAt: new Date('2026-11-24T10:00:00Z'), reference: 'BOOST-EX', orderRef: null, details: null,
      },
    ];
    const queryRaw = jest.fn(async (query: { strings?: readonly string[]; values?: readonly unknown[] }) => {
      const sql = query.strings?.join('') ?? '';
      const values = query.values ?? [];
      const status = values.find((value): value is string => typeof value === 'string');
      const filtered = rawRows.filter((row) => !status || row.status === status);
      if (sql.includes('COUNT(*)')) return [{ total: BigInt(filtered.length) }];
      const numericValues = values.filter((value): value is number => typeof value === 'number');
      const [offset = 0, limit = filtered.length] = numericValues.slice(-2);
      return filtered.slice(offset, offset + limit);
    });
    const db = {
      $queryRaw: queryRaw,
    } as unknown as ConstructorParameters<typeof PlatformFinanceService>[0];

    return { service: new PlatformFinanceService(db), queryRaw };
  }

  it('merges service fees and verified boosts in date order', async () => {
    const { service } = incomeService();

    const result = await service.income({ page: 1, limit: 10 });

    expect(result.total).toBe(4);
    expect(result.items.map((item) => `${item.source}:${item.id}`)).toEqual([
      'BOOST:boost-active-0001',
      'SERVICE_FEE:fee-paid',
      'SERVICE_FEE:fee-unbilled',
      'BOOST:boost-expired-0001',
    ]);
    expect(result.items[0]).toEqual(
      expect.objectContaining({ amountTzs: '2000', status: 'ACTIVE', reference: 'BOOST-AC' }),
    );
  });

  it('filters by source and status and paginates without affecting other sources', async () => {
    const { service } = incomeService();

    const result = await service.income({ source: 'SERVICE_FEE', status: 'PAID', page: 1, limit: 1 });

    expect(result.total).toBe(1);
    expect(result.items[0]).toEqual(
      expect.objectContaining({
        id: 'fee-paid',
        amountTzs: '70',
        status: 'PAID',
        orderRef: 'ORD-100',
        merchantName: 'Duka Kivule',
      }),
    );
  });

  it('paginates the merged income list', async () => {
    const { service } = incomeService();

    const result = await service.income({ page: 2, limit: 2 });

    expect(result.items.map((item) => item.id)).toEqual(['fee-unbilled', 'boost-expired-0001']);
    expect(result).toEqual(expect.objectContaining({ page: 2, limit: 2, total: 4 }));
  });
});
