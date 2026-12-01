import './test-env.setup';
import { ConfigService } from '@nestjs/config';
import { AuthenticatedUser } from '@common/security/auth.types';
import { PrismaService } from '@database/prisma.service';
import { DriverQueueService } from '@modules/12-dispatch/driver-queue.service';
import { MerchantFleetService } from '@modules/12-dispatch/merchant-fleet.service';
import { DeliveryZonesService } from '@modules/16-platform-admin/delivery-zones.service';
import { resolveDeliveryZone } from '@modules/16-platform-admin/zone-resolution';
import { EvpayClient } from '@modules/19-marketplace-growth/evpay.client';
import { accrueServiceFee, FEE_CONFIG_ID, isoWeekKey } from '@modules/19-marketplace-growth/service-fee';
import { MerchantWalletService } from '@modules/19-marketplace-growth/wallet.service';

const SELLER_ID = '20000000-0000-4000-8000-000000000001';
const BUYER_ID = '20000000-0000-4000-8000-000000000002';
const ORDER_ID = '20000000-0000-4000-8000-000000000003';
const MERCHANT_ID = '20000000-0000-4000-8000-000000000004';

describe('Double-sided B2B service fees', () => {
  it('derives ISO-8601 billing week keys without DST drift', () => {
    expect(isoWeekKey(new Date('2026-01-01T00:00:00Z'))).toBe('2026-W01');
    expect(isoWeekKey(new Date('2026-11-30T00:00:00Z'))).toBe('2026-W49');
    expect(isoWeekKey(new Date('2024-12-30T00:00:00Z'))).toBe('2025-W01');
    expect(isoWeekKey(new Date('2026-12-31T00:00:00Z'))).toBe('2026-W53');
  });

  it('accrues independent SELLER and BUYER ledger rows at 10 TZS each', async () => {
    const createMany = jest.fn(async () => ({ count: 2 }));
    const updateMany = jest.fn(async () => ({ count: 0 }));
    const audit = jest.fn(async () => ({}));
    const tx = {
      platformServiceFeeConfig: {
        findUnique: jest.fn(async () => ({
          id: FEE_CONFIG_ID,
          isEnabled: true,
          isSellerFeeEnabled: true,
          isBuyerFeeEnabled: true,
          feePerUnitTzs: 10n,
          sellerFeePerUnitTzs: 10n,
          buyerFeePerUnitTzs: 10n,
          minPaymentThresholdTzs: 1000n,
          applicableRoles: ['SUPPLIER', 'WHOLESALER'],
          sellerTargetRoles: ['SUPPLIER'],
          buyerTargetRoles: ['WHOLESALER'],
          eligibleUnitCodes: ['CARTON', 'CRATE'],
        })),
      },
      order: {
        findUnique: jest.fn(async () => ({
          id: ORDER_ID,
          status: 'DELIVERED',
          sellerBusinessId: SELLER_ID,
          buyerUserId: BUYER_ID,
          deliveredAt: new Date('2026-11-30T10:00:00Z'),
          seller: { owner: { role: 'SUPPLIER' } },
          buyer: { role: 'WHOLESALER' },
          items: [
            { unitType: 'CARTON', quantity: 5 },
            { unitType: 'CRATE', quantity: 2 },
            { unitType: 'UNIT', quantity: 100 },
          ],
        })),
      },
      businessProfile: {
        findFirst: jest.fn(async () => ({ id: BUYER_ID })),
        updateMany,
      },
      merchantServiceFeeEntry: { createMany, updateMany },
      merchantWalletTransaction: { create: jest.fn(async () => ({ id: 'wallet-tx' })) },
      financialAuditLog: { create: audit },
    } as any;

    await accrueServiceFee(tx, ORDER_ID, 'admin-1');

    expect(createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          businessProfileId: SELLER_ID,
          partySide: 'SELLER',
          partyRole: 'SUPPLIER',
          billingWeekKey: '2026-W49',
          eligibleUnitCount: 7,
          ratePerUnitTzs: 10n,
          totalFeeTzs: 70n,
        }),
        expect.objectContaining({
          businessProfileId: BUYER_ID,
          partySide: 'BUYER',
          partyRole: 'WHOLESALER',
          billingWeekKey: '2026-W49',
          eligibleUnitCount: 7,
          ratePerUnitTzs: 10n,
          totalFeeTzs: 70n,
        }),
      ],
      skipDuplicates: true,
    });
    expect(audit).toHaveBeenCalledTimes(2);
  });

  it('never charges retail dukas or consumers', async () => {
    const createMany = jest.fn(async () => ({ count: 0 }));
    const tx = {
      platformServiceFeeConfig: {
        findUnique: jest.fn(async () => ({
          id: FEE_CONFIG_ID,
          isEnabled: true,
          sellerFeePerUnitTzs: 10n,
          buyerFeePerUnitTzs: 10n,
          sellerTargetRoles: ['SUPPLIER'],
          buyerTargetRoles: ['WHOLESALER'],
          applicableRoles: ['SUPPLIER', 'WHOLESALER'],
          eligibleUnitCodes: ['CARTON'],
        })),
      },
      order: {
        findUnique: jest.fn(async () => ({
          id: ORDER_ID,
          status: 'DELIVERED',
          sellerBusinessId: SELLER_ID,
          seller: { owner: { role: 'RETAILER' } },
          buyer: { role: 'CONSUMER' },
          items: [{ unitType: 'CARTON', quantity: 5 }],
        })),
      },
      merchantServiceFeeEntry: { createMany },
    } as any;
    await accrueServiceFee(tx, ORDER_ID, 'admin-1');
    expect(createMany).not.toHaveBeenCalled();
  });
});

describe('Evpay instant and weekly fee settlement', () => {
  function webhookService(purpose: string, metadata: Record<string, unknown>) {
    const walletTx = {
      id: 'wallet-tx-1',
      businessProfileId: MERCHANT_ID,
      txRef: 'EVP-FEE-001',
      externalProviderRef: null as string | null,
      txType: 'FEE_INSTANT_PAY',
      purpose,
      baseAmountTzs: 70n,
      totalChargedTzs: 71n,
      status: 'PENDING',
      metadata,
    };
    const feeUpdate = jest.fn(async () => ({ count: 1 }));
    const tx = {
      merchantWalletTransaction: {
        findFirst: jest.fn(async () => walletTx),
        update: jest.fn(async ({ data }: any) => {
          Object.assign(walletTx, data);
          return { ...walletTx };
        }),
        create: jest.fn(async ({ data }: any) => ({ id: 'settlement-tx', ...data })),
      },
      merchantServiceFeeEntry: { updateMany: feeUpdate },
      businessProfile: { update: jest.fn(async () => ({})) },
      merchantSponsorship: { update: jest.fn(async () => ({})) },
      financialAuditLog: { create: jest.fn(async () => ({})) },
    };
    const db = {
      runInTransaction: jest.fn(async (_level: string, cb: (t: any) => any) => cb(tx)),
    } as unknown as PrismaService;
    const config = new ConfigService();
    return {
      service: new MerchantWalletService(db, new EvpayClient(config)),
      feeUpdate,
    };
  }

  const callback = {
    event: 'payment.succeeded',
    timestamp: Math.floor(Date.now() / 1000),
    data: {
      id: 'EVP-PROVIDER-001',
      orderReference: 'EVP-FEE-001',
      status: 'SUCCESS',
      amount: 71,
      currency: 'TZS',
    },
  };

  it('marks a single order fee PAID via EVPAY_INSTANT', async () => {
    const { service, feeUpdate } = webhookService('PAY_SINGLE_ORDER_FEE', {
      orderId: ORDER_ID,
      partySide: 'SELLER',
      billingWeekKey: '2026-W49',
    });
    await service.handleWebhook(callback);
    expect(feeUpdate).toHaveBeenCalledWith({
      where: {
        businessProfileId: MERCHANT_ID,
        settlementStatus: 'UNBILLED',
        orderId: ORDER_ID,
        partySide: 'SELLER',
      },
      data: expect.objectContaining({ settlementStatus: 'PAID', settledVia: 'EVPAY_INSTANT' }),
    });
  });

  it('marks a whole billing week PAID via EVPAY_WEEKLY', async () => {
    const { service, feeUpdate } = webhookService('SETTLE_WEEKLY_FEES', {
      billingWeekKey: '2026-W49',
    });
    await service.handleWebhook(callback);
    expect(feeUpdate).toHaveBeenCalledWith({
      where: {
        businessProfileId: MERCHANT_ID,
        settlementStatus: 'UNBILLED',
        billingWeekKey: '2026-W49',
      },
      data: expect.objectContaining({ settlementStatus: 'PAID', settledVia: 'EVPAY_WEEKLY' }),
    });
  });
});

describe('Super Admin delivery-zone resolution', () => {
  const zones = [
    {
      id: 'zone-1',
      code: 'ZONE_KIVULE',
      name: 'Kanda ya Kivule',
      country: 'Tanzania',
      district: 'Ilala',
      radiusKm: 5,
      centerLatitude: -6.86,
      centerLongitude: 39.245,
      coveredWards: ['Kivule'],
    },
    {
      id: 'zone-2',
      code: 'ZONE_ILALA',
      name: 'Kanda ya Ilala',
      country: 'Tanzania',
      district: 'Ilala',
      radiusKm: 5,
      centerLatitude: -6.82,
      centerLongitude: 39.28,
      coveredWards: ['Ilala'],
    },
  ];

  it('prefers an exact ward match over proximity', async () => {
    const db = { deliveryZone: { findMany: jest.fn(async () => zones) } } as any;
    const resolved = await resolveDeliveryZone(db, {
      latitude: -6.82,
      longitude: 39.28,
      ward: 'Kivule',
    });
    expect(resolved).toEqual(expect.objectContaining({ id: 'zone-1', matchedBy: 'WARD' }));
  });

  it('uses the district to disambiguate wards with the same name', async () => {
    const duplicateWardZones = [
      zones[0],
      {
        ...zones[0],
        id: 'zone-3',
        code: 'ZONE_KIVULE_KIBAHA',
        name: 'Kanda ya Kivule Kibaha',
        district: 'Kibaha',
        centerLatitude: -6.78,
        centerLongitude: 38.98,
      },
    ];
    const db = { deliveryZone: { findMany: jest.fn(async () => duplicateWardZones) } } as any;

    const dar = await resolveDeliveryZone(db, {
      latitude: -6.78,
      longitude: 38.98,
      ward: 'Kivule',
      district: 'Ilala',
    });
    expect(dar).toEqual(expect.objectContaining({ id: 'zone-1', matchedBy: 'WARD' }));

    const kibaha = await resolveDeliveryZone(db, {
      latitude: -6.86,
      longitude: 39.245,
      ward: 'Kivule',
      district: 'Kibaha',
    });
    expect(kibaha).toEqual(expect.objectContaining({ id: 'zone-3', matchedBy: 'WARD' }));
  });

  it('uses nearest covered zone when no ward is supplied and ignores zones outside radius', async () => {
    const db = { deliveryZone: { findMany: jest.fn(async () => zones) } } as any;
    await expect(
      resolveDeliveryZone(db, { latitude: -7.5, longitude: 39.2 }),
    ).resolves.toBeNull();
    const resolved = await resolveDeliveryZone(db, {
      latitude: -6.859,
      longitude: 39.244,
    });
    expect(resolved).toEqual(expect.objectContaining({ id: 'zone-1', matchedBy: 'PROXIMITY' }));
  });
});

describe('Delivery zone order map', () => {
  const zone = {
    id: 'zone-1',
    code: 'ZONE_KIVULE',
    name: 'Kanda ya Kivule',
    country: 'Tanzania',
    region: 'Dar Es Salaam',
    district: 'Ilala',
    centerLatitude: -6.86,
    centerLongitude: 39.245,
    radiusKm: 5,
    coveredWards: ['Kivule'],
    coveredStreets: ['Magore'],
    isActive: true,
  };
  const buyer = { id: 'buyer-1', fullName: 'Asha Mohamed', phoneE164: '+255712345678' };
  const driver = { id: 'driver-1', fullName: 'Juma Said' };
  const seller = {
    id: 'seller-1',
    businessName: 'Duka Kivule',
    smsShortCode: 'DKV01',
    tier: 'SUPPLIER',
    ward: 'Kivule',
    district: 'Ilala',
    latitude: -6.86,
    longitude: 39.245,
    owner: { fullName: 'Mohamed Ali' },
  };

  function row(overrides: Record<string, unknown> = {}) {
    return {
      id: `order-${Object.keys(overrides).length}`,
      orderRef: 'ABC12345',
      status: 'PLACED',
      placedAt: new Date('2026-11-30T08:00:00Z'),
      expectedTotalTzs: '15000',
      deliveryFeeTzs: '2000',
      deliveryZoneWard: null,
      deliveryZoneId: null,
      buyer,
      seller,
      driver,
      savedLocation: null,
      ...overrides,
    };
  }

  function serviceWith(orders: ReturnType<typeof row>[]) {
    const db = {
      deliveryZone: { findUnique: jest.fn(async () => zone) },
      order: { findMany: jest.fn(async () => orders) },
    } as unknown as PrismaService;
    return new DeliveryZonesService(db);
  }

  it('includes assigned, saved-location, ward and proximity orders with buyer and Merchant details', async () => {
    const service = serviceWith([
      row({
        id: 'order-assigned',
        deliveryZoneId: zone.id,
        savedLocation: {
          id: 'location-1',
          label: 'Nyumbani Kivule',
          zoneWard: 'Kivule',
          mainRoadName: 'Magore Road',
          latitude: -6.861,
          longitude: 39.246,
          deliveryZoneId: zone.id,
        },
      }),
      row({
        id: 'order-saved',
        savedLocation: {
          id: 'location-2',
          label: 'Duka Kivule',
          zoneWard: 'Kivule',
          mainRoadName: 'Magore Road',
          latitude: -6.862,
          longitude: 39.247,
          deliveryZoneId: zone.id,
        },
      }),
      row({ id: 'order-ward', deliveryZoneWard: 'kivule ' }),
      row({
        id: 'order-proximity',
        savedLocation: {
          id: 'location-3',
          label: 'Kivule Station',
          zoneWard: 'Other Ward',
          mainRoadName: 'Station Road',
          latitude: -6.88,
          longitude: 39.26,
          deliveryZoneId: null,
        },
      }),
    ]);

    const result = await service.getOrderMap(zone.id);

    expect(result.summary).toEqual(
      expect.objectContaining({ orderCount: 4, merchantCount: 1, gpsPinnedCount: 4 }),
    );
    expect(result.orders.map((order) => order.matchReason)).toEqual([
      'ASSIGNED',
      'SAVED_LOCATION',
      'WARD',
      'PROXIMITY',
    ]);
    expect(result.orders[0]).toEqual(
      expect.objectContaining({
        buyer: { userId: buyer.id, fullName: buyer.fullName, phoneE164: buyer.phoneE164 },
        merchant: expect.objectContaining({ businessName: seller.businessName, smsShortCode: seller.smsShortCode }),
        pin: expect.objectContaining({ source: 'CUSTOMER', latitude: -6.861 }),
        expectedTotalTzs: '15000',
      }),
    );
  });

  it('excludes orders outside the zone and groups the rest by Merchant', async () => {
    const secondSeller = { ...seller, id: 'seller-2', businessName: 'Duka Magore', smsShortCode: 'DMG02' };
    const service = serviceWith([
      row({ id: 'order-1', deliveryZoneId: zone.id }),
      row({ id: 'order-2', deliveryZoneId: zone.id, seller: secondSeller }),
      row({
        id: 'order-outside',
        savedLocation: {
          id: 'far-location',
          label: 'Mwanza',
          zoneWard: 'Mwanza',
          mainRoadName: '',
          latitude: -2.5,
          longitude: 32.9,
          deliveryZoneId: null,
        },
        seller: { ...secondSeller, ward: 'Mwanza', latitude: -2.5, longitude: 32.9 },
      }),
    ]);

    const result = await service.getOrderMap(zone.id);

    expect(result.orders.map((order) => order.id)).toEqual(['order-1', 'order-2']);
    expect(result.groups).toHaveLength(2);
    expect(result.groups.map((group) => group.merchant.businessProfileId)).toEqual([
      'seller-1',
      'seller-2',
    ]);
    expect(result.groups[0].orders).toHaveLength(1);
  });

  it('rejects an unknown zone', async () => {
    const db = {
      deliveryZone: { findUnique: jest.fn(async () => null) },
      order: { findMany: jest.fn() },
    } as unknown as PrismaService;
    await expect(new DeliveryZonesService(db).getOrderMap('missing')).rejects.toThrow(
      'Delivery zone not found.',
    );
  });
});

describe('Driver shift status', () => {
  const driverUserId = '20000000-0000-4000-8000-000000000099';

  it('defaults to online when a driver has no active fleet link', async () => {
    const db = {
      merchantDriverLink: { findFirst: jest.fn(async () => null) },
    } as unknown as PrismaService;
    const service = new MerchantFleetService(db);
    await expect(service.getShift(driverUserId)).resolves.toEqual({
      driverUserId,
      isDriverOnline: true,
    });
  });

  it('returns the persisted offline state from the newest active fleet link', async () => {
    const findFirst = jest.fn(async () => ({ isDriverOnline: false }));
    const updateMany = jest.fn(async () => ({ count: 2 }));
    const db = {
      merchantDriverLink: { findFirst, updateMany },
    } as unknown as PrismaService;
    const service = new MerchantFleetService(db);
    await expect(service.getShift(driverUserId)).resolves.toEqual({
      driverUserId,
      isDriverOnline: false,
    });
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { driverUserId, fleetStatus: 'ACTIVE' } }),
    );
    await expect(service.setShift(driverUserId, true)).resolves.toEqual({
      driverUserId,
      isDriverOnline: true,
      updatedFleetLinks: 2,
    });
    expect(updateMany).toHaveBeenCalledWith({
      where: { driverUserId },
      data: { isDriverOnline: true },
    });
  });
});

describe('Merchant driver queue ranking and split planning', () => {
  const sellerId = MERCHANT_ID;
  const user = { sub: 'merchant-user', role: 'SUPPLIER' } as AuthenticatedUser;
  const fleet = { merchantId: jest.fn(async () => sellerId) } as unknown as MerchantFleetService;

  function makeQueueService(links: any[], orders: any[]) {
    const dispatch = { dispatchOrderAndAllocatePins: jest.fn() } as any;
    const db = {
      deliveryRouteBatch: {
        findFirst: jest.fn(async () => ({
          id: 'batch-1',
          batchCode: 'BATCH-KIVULE-20261130-01',
          status: 'FORMING',
          queuePosition: 1,
          totalCartonsCount: 40,
          seller: { latitude: -6.86, longitude: 39.245 },
        })),
        update: jest.fn(async ({ data }: any) => ({ batchCode: 'BATCH-KIVULE-20261130-01', ...data })),
      },
      merchantDriverLink: { findMany: jest.fn(async () => links), updateMany: jest.fn() },
      userSavedLocation: { findMany: jest.fn(async () => []) },
      order: { findMany: jest.fn(async () => orders) },
      $transaction: jest.fn(async (cb: (t: any) => any) => cb({
        merchantDriverLink: { updateMany: jest.fn() },
        deliveryRouteBatch: {
          update: jest.fn(async ({ data }: any) => ({ batchCode: 'BATCH-KIVULE-20261130-01', ...data })),
        },
        securityAuditLog: { create: jest.fn() },
      })),
    } as unknown as PrismaService;
    return { service: new DriverQueueService(db, dispatch, fleet), db };
  }

  const orders = [
    { id: 'order-a', items: [{ unitType: 'CARTON', quantity: 25 }] },
    { id: 'order-b', items: [{ unitType: 'CRATE', quantity: 15 }] },
  ];

  it('ranks the smallest suitable vehicle first, then the least busy driver', async () => {
    const links = [
      {
        driverUserId: 'truck-1',
        vehicleType: 'TRUCK',
        maxCartonCapacity: 1000,
        plateNumber: null,
        activeBatchCount: 0,
        lastDispatchedAt: null,
        driver: { fullName: 'Truck Driver', phoneE164: '+255710000001' },
      },
      {
        driverUserId: 'kirikuu-2',
        vehicleType: 'KIRIKUU',
        maxCartonCapacity: 80,
        plateNumber: 'T200ABC',
        activeBatchCount: 1,
        lastDispatchedAt: new Date('2026-11-29T00:00:00Z'),
        driver: { fullName: 'Kirikuu Driver', phoneE164: '+255710000002' },
      },
      {
        driverUserId: 'bajaji-3',
        vehicleType: 'BAJAJI',
        maxCartonCapacity: 25,
        plateNumber: null,
        activeBatchCount: 2,
        lastDispatchedAt: null,
        driver: { fullName: 'Bajaji Driver', phoneE164: '+255710000003' },
      },
    ];
    const { service } = makeQueueService(links, orders);
    const queue = await service.rankedDrivers(user, undefined, 'batch-1');
    expect(queue.ranked.map((row: any) => row.driverUserId)).toEqual([
      'kirikuu-2',
      'truck-1',
      'bajaji-3',
    ]);
    expect(queue.ranked[0].suitable).toBe(true);
    expect(queue.ranked[2].suitable).toBe(false);
  });

  it('splits a batch across ranked vehicles when no single driver can carry it', async () => {
    const links = [
      {
        driverUserId: 'boda-1',
        vehicleType: 'BODA',
        maxCartonCapacity: 10,
        plateNumber: null,
        activeBatchCount: 0,
        lastDispatchedAt: null,
        driver: { fullName: 'Boda One', phoneE164: '+255710000001' },
      },
      {
        driverUserId: 'bajaji-2',
        vehicleType: 'BAJAJI',
        maxCartonCapacity: 25,
        plateNumber: null,
        activeBatchCount: 0,
        lastDispatchedAt: null,
        driver: { fullName: 'Bajaji Two', phoneE164: '+255710000002' },
      },
      {
        driverUserId: 'kirikuu-3',
        vehicleType: 'KIRIKUU',
        maxCartonCapacity: 80,
        plateNumber: null,
        activeBatchCount: 0,
        lastDispatchedAt: null,
        driver: { fullName: 'Kirikuu Three', phoneE164: '+255710000003' },
      },
    ];
    const { service } = makeQueueService(links, orders);
    const queue = await service.rankedDrivers(user, undefined, 'batch-1');
    expect(queue.suggestedSplit.map((row: any) => row.driverUserId)).toEqual([
      'bajaji-2',
      'kirikuu-3',
    ]);
    expect(queue.suggestedSplit[0].orderIds).toEqual(['order-a']);
    expect(queue.suggestedSplit[1].orderIds).toEqual(['order-b']);
  });

  it('rejects a manual override that cannot carry every order in the batch', async () => {
    const links = [
      {
        driverUserId: 'bajaji-1',
        vehicleType: 'BAJAJI',
        maxCartonCapacity: 25,
        driver: { fullName: 'Bajaji One' },
      },
    ];
    const { service } = makeQueueService(links, orders);
    await expect(
      service.dispatchBatch(user, undefined, 'batch-1', { driverUserIds: ['bajaji-1'] }),
    ).rejects.toThrow(/covers only 1 of 2 orders/);
  });
});
