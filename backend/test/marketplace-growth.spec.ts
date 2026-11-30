import './test-env.setup';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { AuthenticatedUser } from '@common/security/auth.types';
import { Role } from '@common/security/roles.enum';
import { PrismaService } from '@database/prisma.service';
import { RealtimeGateway } from '@modules/13-notifications/realtime.gateway';
import { MonetizationService } from '@modules/19-marketplace-growth/monetization.service';
import { rankMerchants, rankingScore } from '@modules/19-marketplace-growth/merchant-ranking';
import { SupportReviewsService } from '@modules/19-marketplace-growth/support-reviews.service';
import { accrueServiceFee, FEE_CONFIG_ID } from '@modules/19-marketplace-growth/service-fee';

const ADMIN_ID = '00000000-0000-4000-8000-0000000000aa';
const BUYER_ID = '00000000-0000-4000-8000-0000000000bb';
const DRIVER_ID = '00000000-0000-4000-8000-0000000000cc';
const SELLER_ID = '00000000-0000-4000-8000-0000000000dd';
const ORDER_ID = '00000000-0000-4000-8000-0000000000ee';
const TICKET_ID = '00000000-0000-4000-8000-0000000000ff';
const OTHER_TICKET_ID = '00000000-0000-4000-8000-000000000101';

const buyer = { sub: BUYER_ID, role: Role.CONSUMER } as AuthenticatedUser;
const intruder = { sub: '00000000-0000-4000-8000-000000000999', role: Role.CONSUMER } as AuthenticatedUser;
const admin = { sub: ADMIN_ID, role: Role.SUPER_ADMIN } as AuthenticatedUser;

const rankingConfig = {
  isSponsoredBoostEnabled: true,
  organicVelocityWeight: 40,
  proximityWeight: 35,
  sponsoredBoostWeight: 100,
};

describe('Marketplace growth: service fees', () => {
  function feeTx(overrides: {
    enabled?: boolean;
    role?: string;
    tier?: string;
    status?: string;
    rate?: bigint;
    applicableRoles?: string[];
    eligibleUnitCodes?: string[];
    items?: Array<{ unitType: string; quantity: number }>;
    insertCount?: number;
    sufficientWallet?: boolean;
  } = {}) {
    const createMany = jest.fn(async () => ({ count: overrides.insertCount ?? 1 }));
    const feeUpdate = jest.fn(async () => ({ count: 1 }));
    const walletDeduct = jest.fn(async () => ({ count: overrides.sufficientWallet ? 1 : 0 }));
    const walletTxCreate = jest.fn(async () => ({}));
    const audit = jest.fn(async () => ({}));
    const tx = {
      platformServiceFeeConfig: {
        findUnique: jest.fn(async () => ({
          id: FEE_CONFIG_ID,
          isEnabled: overrides.enabled ?? true,
          feePerUnitTzs: overrides.rate ?? 1n,
          minPaymentThresholdTzs: 1000n,
          passThroughGatewayFee: false,
          gatewayFeeBps: 200,
          applicableRoles: overrides.applicableRoles ?? ['SUPPLIER', 'WHOLESALER'],
          eligibleUnitCodes: overrides.eligibleUnitCodes ?? ['CARTON', 'CRATE'],
        })),
      },
      businessProfile: { updateMany: walletDeduct },
      order: {
        findUnique: jest.fn(async () => ({
          id: ORDER_ID,
          status: overrides.status ?? 'DELIVERED',
          sellerBusinessId: SELLER_ID,
          seller: {
            tier: overrides.tier ?? 'WHOLESALE',
            owner: { role: overrides.role ?? 'WHOLESALER' },
          },
          items: overrides.items ?? [
            { unitType: 'CARTON', quantity: 2 },
            { unitType: 'CRATE', quantity: 1 },
            { unitType: 'UNIT', quantity: 99 },
          ],
        })),
      },
      merchantServiceFeeEntry: { createMany, updateMany: feeUpdate },
      merchantWalletTransaction: { create: walletTxCreate },
      financialAuditLog: { create: audit },
    };
    return { tx: tx as unknown as Parameters<typeof accrueServiceFee>[0], createMany, feeUpdate, walletDeduct, walletTxCreate, audit };
  }

  it('charges exactly 1 whole TZS per eligible CARTON/CRATE on a delivered B2B order', async () => {
    const { tx, createMany, audit } = feeTx();
    await accrueServiceFee(tx, ORDER_ID, ADMIN_ID);
    expect(createMany).toHaveBeenCalledWith({
      data: [expect.objectContaining({
        businessProfileId: SELLER_ID,
        orderId: ORDER_ID,
        sellerRole: 'WHOLESALER',
        eligibleUnitCount: 3,
        ratePerUnitTzs: 1n,
        totalFeeTzs: 3n,
      })],
      skipDuplicates: true,
    });
    expect(audit).toHaveBeenCalledWith({
      data: expect.objectContaining({
        eventType: 'B2B_SERVICE_FEE_ACCRUED',
        amountTzs: 3n,
      }),
    });
  });

  it('charges nothing when the fee engine is disabled', async () => {
    const { tx, createMany } = feeTx({ enabled: false });
    await accrueServiceFee(tx, ORDER_ID, ADMIN_ID);
    expect(createMany).not.toHaveBeenCalled();
  });

  it.each(['RETAILER', 'CONSUMER', 'DRIVER'])('rejects non-B2B seller roles (%s)', async (role) => {
    const { tx, createMany } = feeTx({ role });
    await accrueServiceFee(tx, ORDER_ID, ADMIN_ID);
    expect(createMany).not.toHaveBeenCalled();
  });

  it('respects the Super Admin configurable role list', async () => {
    const { tx, createMany } = feeTx({ role: 'WHOLESALER', applicableRoles: ['SUPPLIER'] });
    await accrueServiceFee(tx, ORDER_ID, ADMIN_ID);
    expect(createMany).not.toHaveBeenCalled();
  });

  it('charges nothing before the order reaches DELIVERED', async () => {
    const { tx, createMany } = feeTx({ status: 'DISPATCHED' });
    await accrueServiceFee(tx, ORDER_ID, ADMIN_ID);
    expect(createMany).not.toHaveBeenCalled();
  });

  it('is idempotent by orderId: skipped inserts create no second audit row', async () => {
    const { tx, createMany, audit } = feeTx({ insertCount: 0 });
    await accrueServiceFee(tx, ORDER_ID, ADMIN_ID);
    expect(createMany).toHaveBeenCalledWith(expect.objectContaining({ skipDuplicates: true }));
    expect(audit).not.toHaveBeenCalled();
  });

  it('atomically deducts the exact fee from a funded wallet and marks the entry PAID', async () => {
    const { tx, walletDeduct, walletTxCreate, feeUpdate, audit } = feeTx({ sufficientWallet: true });
    await accrueServiceFee(tx, ORDER_ID, ADMIN_ID);
    expect(walletDeduct).toHaveBeenCalledWith({
      where: { id: SELLER_ID, serviceWalletBalanceTzs: { gte: 3n } },
      data: { serviceWalletBalanceTzs: { decrement: 3n } },
    });
    expect(walletTxCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        txRef: `FEE-${ORDER_ID}`,
        txType: 'FEE_DEDUCTION',
        baseAmountTzs: 3n,
        totalChargedTzs: 3n,
        status: 'COMPLETED',
      }),
    }));
    expect(feeUpdate).toHaveBeenCalledWith(expect.objectContaining({
      data: { settlementStatus: 'PAID' },
    }));
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        amountTzs: 3n,
        details: expect.objectContaining({ settlementStatus: 'PAID' }),
      }),
    }));
  });

  it('falls back to an idempotent UNBILLED ledger entry when the wallet cannot cover the fee', async () => {
    const { tx, walletDeduct, walletTxCreate, feeUpdate, audit } = feeTx({ sufficientWallet: false });
    await accrueServiceFee(tx, ORDER_ID, ADMIN_ID);
    expect(walletDeduct).toHaveBeenCalled();
    expect(walletTxCreate).not.toHaveBeenCalled();
    expect(feeUpdate).not.toHaveBeenCalled();
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        details: expect.objectContaining({ settlementStatus: 'UNBILLED' }),
      }),
    }));
  });
});

describe('Marketplace growth: ranking', () => {
  const base = {
    completedDay: 20,
    completedWeek: 80,
    terminalWeek: 80,
    averageRating: 4.8,
    totalReviewsCount: 20,
  };

  it('lets a paid boost outrank a closer organic merchant only while enabled', () => {
    const organic = rankingScore({ ...base, distanceKm: 1, multiplier: 0 }, rankingConfig);
    const sponsored = rankingScore({ ...base, distanceKm: 5, multiplier: 2 }, rankingConfig);
    expect(sponsored.isSponsored).toBe(true);
    expect(sponsored.rankBadge).toBe('Sponsored');
    expect(sponsored.rankingScore).toBeGreaterThan(organic.rankingScore);

    const disabled = { ...rankingConfig, isSponsoredBoostEnabled: false };
    const unboosted = rankingScore({ ...base, distanceKm: 5, multiplier: 2 }, disabled);
    expect(unboosted.isSponsored).toBe(false);
    expect(unboosted.rankBadge).toBe('Top Seller');
    expect(unboosted.rankingScore).toBeCloseTo(
      rankingScore({ ...base, distanceKm: 5, multiplier: 0 }, disabled).rankingScore,
    );
  });

  it('rewards completed-order velocity and verified rating quality', () => {
    const quiet = rankingScore({ distanceKm: 2, completedDay: 0, completedWeek: 1, terminalWeek: 4, averageRating: 5, totalReviewsCount: 0, multiplier: 0 }, rankingConfig);
    const busy = rankingScore({ distanceKm: 2, completedDay: 10, completedWeek: 40, terminalWeek: 42, averageRating: 5, totalReviewsCount: 25, multiplier: 0 }, rankingConfig);
    expect(busy.rankingScore).toBeGreaterThan(quiet.rankingScore);
  });

  it('sorts a discovery result set by composite score and attaches badges', async () => {
    const db = {
      platformBoostConfig: { findUniqueOrThrow: jest.fn(async () => rankingConfig) },
      $queryRaw: jest.fn(async () => [
        { id: 'near', ...base, distanceKm: 1, multiplier: 0 },
        { id: 'far-sponsored', ...base, distanceKm: 6, multiplier: 3 },
      ]),
    } as unknown as PrismaService;
    const ranked = await rankMerchants(db, [
      { merchantId: 'near', distanceKm: 1 },
      { merchantId: 'far-sponsored', distanceKm: 6 },
    ]);
    expect(ranked.map((m) => m.merchantId)).toEqual(['far-sponsored', 'near']);
    expect(ranked[0].isSponsored).toBe(true);
    expect(ranked[0].rankBadge).toBe('Sponsored');
  });
});

function monetizationDb() {
    const update = jest.fn(async ({ data }: any) => data);
    const audit = jest.fn(async () => ({}));
    const planFindFirst = jest.fn(async (): Promise<any> => null);
    const planCreate = jest.fn(async ({ data }: any) => ({ id: 'plan-1', ...data }));
    const planUpdate = jest.fn(async ({ data }: any) => ({ id: 'plan-1', ...data }));
    const planFindMany = jest.fn(async () => [
      {
        id: 'plan-1',
        code: 'DAILY_BOOST',
        name: 'Boost ya Siku',
        description: 'Siku moja',
        durationDays: 1,
        priceTzs: 2000n,
        boostMultiplier: 2,
        isActive: true,
        sortOrder: 1,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]);
    const tx = {
      platformServiceFeeConfig: { update },
      platformBoostConfig: {
        update,
        findUniqueOrThrow: jest.fn(async () => ({
          isSponsoredBoostEnabled: false,
          dailySponsorshipPriceTzs: 5000n,
          weeklySponsorshipPriceTzs: 25000n,
        })),
      },
      platformSponsorshipPlan: {
        findFirst: planFindFirst,
        create: planCreate,
        update: planUpdate,
      },
      securityAuditLog: { create: audit },
      businessProfile: { findUnique: jest.fn(async () => ({ accountStatus: 'ACTIVE', owner: { isActive: true } })) },
    };
    const db = {
      runInTransaction: jest.fn(async (_level: string, cb: (t: any) => any) => cb(tx)),
      platformServiceFeeConfig: { findUniqueOrThrow: jest.fn(async () => ({ id: FEE_CONFIG_ID, feePerUnitTzs: 10n })) },
      platformBoostConfig: { findUniqueOrThrow: jest.fn(async () => ({ id: 'boost-config', isSponsoredBoostEnabled: true })) },
      platformSponsorshipPlan: { findMany: planFindMany },
      merchantServiceFeeEntry: { aggregate: jest.fn(async () => ({ _sum: { totalFeeTzs: 0n }, _count: 0 })) },
      merchantSponsorship: { findMany: jest.fn(async () => []) },
    } as unknown as PrismaService;
    return { service: new MonetizationService(db), update, audit, planFindFirst, planCreate, planUpdate, planFindMany };
  }

describe('Marketplace growth: admin config', () => {
  it('toggles the fee engine and stores whole-TZS money as BigInt', async () => {
    const { service, update } = monetizationDb();
    await service.updateFees({ isEnabled: true, feePerUnitTzs: '1' }, ADMIN_ID);
    expect(update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ isEnabled: true, feePerUnitTzs: 1n, updatedByAdminId: ADMIN_ID }),
    }));
  });

  it('refuses to activate sponsorship while Sponsored Boost is disabled', async () => {
    const { service } = monetizationDb();
    await expect(service.sponsorship({
      businessProfileId: SELLER_ID,
      tierCode: 'DAILY_BOOST',
      status: 'ACTIVE',
      boostMultiplier: 2,
      amountPaidTzs: '5000',
      startsAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 86400000).toISOString(),
    }, ADMIN_ID)).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('Marketplace growth: prepared sponsorship plans', () => {
  it('lets Super Admin save a plan with whole-TZS BigInt pricing and an audit trail', async () => {
    const { service, planCreate, audit } = monetizationDb();

    const result = await service.saveSponsorshipPlan({
      code: 'week_plus',
      name: ' Boost Wiki ',
      description: ' Wiki nzima ',
      durationDays: 7,
      priceTzs: '15000',
      boostMultiplier: 3,
      isActive: true,
      sortOrder: 2,
    }, ADMIN_ID);

    expect(result.id).toBe('plan-1');
    expect(planCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        code: 'WEEK_PLUS',
        name: 'Boost Wiki',
        description: 'Wiki nzima',
        durationDays: 7,
        priceTzs: 15000n,
        boostMultiplier: 3,
        createdByAdminId: ADMIN_ID,
      }),
    }));
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        eventType: 'SPONSORSHIP_PLAN_SAVED',
        details: expect.objectContaining({ code: 'WEEK_PLUS', priceTzs: '15000' }),
      }),
    }));
  });

  it('rejects a duplicate plan code', async () => {
    const { service, planFindFirst } = monetizationDb();
    planFindFirst.mockResolvedValueOnce({ id: 'another-plan', code: 'WEEK_PLUS' });

    await expect(service.saveSponsorshipPlan({
      code: 'WEEK_PLUS',
      name: 'Boost Wiki',
      durationDays: 7,
      priceTzs: '15000',
      boostMultiplier: 3,
    }, ADMIN_ID)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('exposes prepared plans in the Merchant monetization summary', async () => {
    const { service, planFindMany } = monetizationDb();

    const summary = await service.summary(SELLER_ID);

    expect(summary.plans).toEqual([expect.objectContaining({ code: 'DAILY_BOOST', priceTzs: 2000n })]);
    expect(planFindMany).toHaveBeenCalledWith(expect.objectContaining({
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    }));
  });
});

describe('Marketplace growth: verified ratings', () => {
  function reviewService(overrides: { prior?: any; status?: string; driverId?: string | null } = {}) {
    const order = {
      id: ORDER_ID,
      buyerUserId: BUYER_ID,
      sellerBusinessId: SELLER_ID,
      driverUserId: overrides.driverId === undefined ? DRIVER_ID : overrides.driverId,
      status: overrides.status ?? 'DELIVERED',
    };
    let stored = overrides.prior ?? null;
    const create = jest.fn(async ({ data }: any) => {
      stored = { id: 'review-1', ...data };
      return stored;
    });
    const aggregate = jest.fn(async () => ({ _avg: { merchantRating: 4.5 }, _count: 2 }));
    const profileUpdate = jest.fn(async () => ({}));
    const tx = {
      $queryRaw: jest.fn(async () => []),
      order: { findUnique: jest.fn(async () => order) },
      merchantReview: {
        findUnique: jest.fn(async () => stored),
        create,
        aggregate,
      },
      businessProfile: { update: profileUpdate },
    };
    const db = { runInTransaction: jest.fn(async (_level: string, cb: (t: any) => any) => cb(tx)) } as unknown as PrismaService;
    const realtime = { sendToUser: jest.fn(), sendToRole: jest.fn() } as unknown as RealtimeGateway;
    return { service: new SupportReviewsService(db, realtime), create, aggregate, profileUpdate };
  }

  it('writes one verified review and atomically refreshes the Merchant average/count', async () => {
    const { service, create, aggregate, profileUpdate } = reviewService();
    await service.review(ORDER_ID, buyer, {
      merchantRating: 4,
      driverRating: 5,
      quickTags: ['FAST', 'VALUE'],
      comment: '  Mzigo mzuri  ',
    });
    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        orderId: ORDER_ID,
        reviewerUserId: BUYER_ID,
        sellerBusinessId: SELLER_ID,
        merchantRating: 4,
        driverRating: 5,
        quickTags: ['FAST', 'VALUE'],
        comment: 'Mzigo mzuri',
      }),
    }));
    expect(aggregate).toHaveBeenCalledWith(expect.objectContaining({ where: { sellerBusinessId: SELLER_ID } }));
    expect(profileUpdate).toHaveBeenCalledWith({
      where: { id: SELLER_ID },
      data: { averageRating: 4.5, totalReviewsCount: 2 },
    });
  });

  it('returns the existing review without repeating the aggregate on a duplicate submission', async () => {
    const prior = { id: 'review-1', orderId: ORDER_ID, merchantRating: 5 };
    const { service, create, aggregate } = reviewService({ prior });
    await expect(service.review(ORDER_ID, buyer, { merchantRating: 1 })).resolves.toEqual(prior);
    expect(create).not.toHaveBeenCalled();
    expect(aggregate).not.toHaveBeenCalled();
  });

  it('isolates rating to the buyer of a delivered order', async () => {
    await expect(reviewService().service.review(ORDER_ID, intruder, { merchantRating: 5 }))
      .rejects.toBeInstanceOf(NotFoundException);
    await expect(reviewService({ status: 'DISPATCHED' }).service.review(ORDER_ID, buyer, { merchantRating: 5 }))
      .rejects.toBeInstanceOf(BadRequestException);
    await expect(reviewService({ driverId: null }).service.review(ORDER_ID, buyer, { merchantRating: 5, driverRating: 4 }))
      .rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('Marketplace growth: support tickets', () => {
  function supportService(overrides: {
    ticketStatus?: string;
    orderStatus?: string;
    orderLinkedToBuyer?: boolean;
  } = {}) {
    const linkedBuyer = overrides.orderLinkedToBuyer === false ? intruder.sub : BUYER_ID;
    const order = {
      id: ORDER_ID,
      buyerUserId: linkedBuyer,
      driverUserId: null,
      seller: { ownerUserId: SELLER_ID },
      status: overrides.orderStatus ?? 'DISPUTED',
    };
    const mine = {
      id: TICKET_ID,
      userId: BUYER_ID,
      status: overrides.ticketStatus ?? 'OPEN',
      priority: 'HIGH',
      subject: 'Mzigo umechelewa',
      messages: [],
      order: null,
      merchant: null,
    };
    const other = { ...mine, id: OTHER_TICKET_ID, userId: intruder.sub, subject: 'Other customer' };
    const ticketCreate = jest.fn(async ({ data }: any) => ({ id: TICKET_ID, ...data }));
    const findMany = jest.fn(async ({ where }: any) => [mine, other].filter((t) => {
      if (where.userId && t.userId !== where.userId) return false;
      if (where.status && t.status !== where.status) return false;
      if (where.priority && t.priority !== where.priority) return false;
      return true;
    }));
    const findUnique = jest.fn(async ({ where }: any) => {
      const found = [mine, other].find((t) => t.id === where.id);
      return found ? { ...found, status: overrides.ticketStatus ?? found.status } : null;
    });
    const update = jest.fn(async ({ data }: any) => ({ ...mine, ...data }));
    const messageCreate = jest.fn(async ({ data }: any) => ({ id: 'message-1', ...data }));
    const audit = jest.fn(async () => ({}));
    const tx = {
      $queryRaw: jest.fn(async () => []),
      order: { findUnique: jest.fn(async () => order) },
      businessProfile: { findFirst: jest.fn(async () => ({ id: SELLER_ID })) },
      supportTicket: {
        create: ticketCreate,
        findMany,
        findUnique,
        findUniqueOrThrow: jest.fn(async () => ({ ...mine, status: overrides.ticketStatus ?? 'OPEN' })),
        update,
      },
      supportTicketMessage: { create: messageCreate },
      securityAuditLog: { create: audit },
    };
    const db = {
      runInTransaction: jest.fn(async (_level: string, cb: (t: any) => any) => cb(tx)),
      supportTicket: { findMany, findUnique },
    } as unknown as PrismaService;
    const realtime = { sendToUser: jest.fn(), sendToRole: jest.fn() } as unknown as RealtimeGateway;
    return { service: new SupportReviewsService(db, realtime), ticketCreate, findMany, update, messageCreate, audit, realtime };
  }

  it('links a ticket to an owned order, assigns priority and opens with the customer message', async () => {
    const { service, ticketCreate } = supportService();
    await service.createTicket(buyer, {
      orderId: ORDER_ID,
      category: 'ORDER_DELAY',
      subject: '  Mzigo umechelewa  ',
      message: '  Tafadhali saidia  ',
    });
    expect(ticketCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        userId: BUYER_ID,
        orderId: ORDER_ID,
        priority: 'HIGH',
        subject: 'Mzigo umechelewa',
        messages: { create: expect.objectContaining({ senderUserId: BUYER_ID, message: 'Tafadhali saidia' }) },
      }),
    }));
  });

  it('rejects tickets linked to somebody else’s order', async () => {
    const { service, ticketCreate } = supportService({ orderLinkedToBuyer: false });
    await expect(service.createTicket(buyer, {
      orderId: ORDER_ID,
      category: 'ORDER_DELAY',
      subject: 'Ningehitaji msaada',
      message: 'Sina ufikiaji wa oda hii',
    })).rejects.toBeInstanceOf(ForbiddenException);
    expect(ticketCreate).not.toHaveBeenCalled();
  });

  it('isolates customer queues and ticket detail by owner', async () => {
    const { service, findMany } = supportService();
    const mine = await service.tickets(buyer, false);
    expect(mine).toHaveLength(1);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ userId: BUYER_ID }) }));
    await expect(service.ticket(intruder, TICKET_ID)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.ticket(admin, TICKET_ID)).resolves.toEqual(expect.objectContaining({ id: TICKET_ID }));
    await expect(service.tickets(buyer, true)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('lets Super Admin resolve tickets with an audit trail and notify the owner', async () => {
    const { service, update, audit, realtime } = supportService();
    await service.updateTicket(admin, TICKET_ID, { status: 'RESOLVED', priority: 'LOW' });
    expect(update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: 'RESOLVED',
        priority: 'LOW',
        resolvedByAdminId: ADMIN_ID,
        resolvedAt: expect.any(Date),
      }),
    }));
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        eventType: 'SUPPORT_TICKET_STATUS_UPDATED',
        details: expect.objectContaining({ ticketId: TICKET_ID }),
      }),
    }));
    expect(realtime.sendToUser).toHaveBeenCalledWith(BUYER_ID, expect.objectContaining({ ticketId: TICKET_ID }));
    expect(realtime.sendToRole).toHaveBeenCalledWith(Role.SUPER_ADMIN, expect.any(Object));
  });

  it('blocks replies on closed tickets and rejects non-admin status changes', async () => {
    const { service, messageCreate } = supportService({ ticketStatus: 'CLOSED' });
    await expect(service.reply(buyer, TICKET_ID, { message: 'More help' })).rejects.toBeInstanceOf(BadRequestException);
    expect(messageCreate).not.toHaveBeenCalled();
    await expect(service.updateTicket(buyer, TICKET_ID, { status: 'CLOSED' })).rejects.toBeInstanceOf(ForbiddenException);
  });
});
