import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '@database/prisma.service';
import { AdminWalletCreditDto, BoostConfigDto, BoostRequestDto, FeeConfigDto, SponsorshipDto, SponsorshipPlanDto } from './growth.dto';
import { BOOST_CONFIG_ID, FEE_CONFIG_ID } from './service-fee';
import { createWalletTxRef } from './wallet-billing';

@Injectable()
export class MonetizationService {
  constructor(private readonly db: PrismaService) {}

  async feeConfig() {
    return this.db.platformServiceFeeConfig.findUniqueOrThrow({ where: { id: FEE_CONFIG_ID } });
  }
  async boostConfig() {
    return this.db.platformBoostConfig.findUniqueOrThrow({ where: { id: BOOST_CONFIG_ID } });
  }

  async sponsorshipPlans() {
    return this.db.platformSponsorshipPlan.findMany({
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
  }

  async saveSponsorshipPlan(dto: SponsorshipPlanDto, adminId: string) {
    const code = dto.code.trim().toUpperCase();
    const priceTzs = BigInt(dto.priceTzs);
    if (priceTzs <= 0n) throw new BadRequestException('Plan price must be greater than zero.');

    return this.db.runInTransaction('ReadCommitted', async (tx) => {
      const duplicate = await tx.platformSponsorshipPlan.findFirst({ where: { code } });
      if (duplicate && duplicate.id !== dto.planId) {
        throw new BadRequestException('A sponsorship plan with that code already exists.');
      }
      const data = {
        code,
        name: dto.name.trim(),
        description: dto.description?.trim() || null,
        durationDays: dto.durationDays,
        priceTzs,
        boostMultiplier: dto.boostMultiplier,
        isActive: dto.isActive ?? true,
        sortOrder: dto.sortOrder ?? 0,
      };
      const plan = dto.planId
        ? await tx.platformSponsorshipPlan.update({ where: { id: dto.planId }, data })
        : await tx.platformSponsorshipPlan.create({
            data: { ...data, createdByAdminId: adminId },
          });
      await tx.securityAuditLog.create({
        data: {
          userId: adminId,
          eventType: 'SPONSORSHIP_PLAN_SAVED',
          details: { planId: plan.id, code, priceTzs: priceTzs.toString() },
        },
      });
      return plan;
    });
  }

  async fees() {
    const [config, totals] = await Promise.all([this.feeConfig(), this.db.$queryRaw`
      SELECT b.id AS "businessProfileId", b.business_name AS "businessName", e.seller_role AS "sellerRole",
        e.party_side AS "partySide", e.party_role AS "partyRole", e.billing_week_key AS "billingWeekKey",
        e.settlement_status AS "settlementStatus", b.service_wallet_balance_tzs::text AS "walletBalanceTzs",
        SUM(e.total_fee_tzs)::text AS "totalFeeTzs", COUNT(*)::int AS "orderCount"
      FROM merchant_service_fee_entries e JOIN business_profiles b ON b.id=e.business_profile_id
      GROUP BY b.id, b.business_name, b.service_wallet_balance_tzs, e.seller_role, e.party_side,
               e.party_role, e.billing_week_key, e.settlement_status ORDER BY b.business_name LIMIT 500
    `]);
    return { config, totals };
  }
  async updateFees(dto: FeeConfigDto, adminId: string) {
    return this.db.runInTransaction('ReadCommitted', async tx => {
      const config = await tx.platformServiceFeeConfig.update({ where: { id: FEE_CONFIG_ID }, data: {
        ...dto,
        feePerUnitTzs: dto.feePerUnitTzs === undefined ? undefined : BigInt(dto.feePerUnitTzs),
        sellerFeePerUnitTzs: dto.sellerFeePerUnitTzs === undefined ? undefined : BigInt(dto.sellerFeePerUnitTzs),
        buyerFeePerUnitTzs: dto.buyerFeePerUnitTzs === undefined ? undefined : BigInt(dto.buyerFeePerUnitTzs),
        minPaymentThresholdTzs: dto.minPaymentThresholdTzs === undefined ? undefined : BigInt(dto.minPaymentThresholdTzs),
        updatedByAdminId: adminId,
      } });
      await tx.securityAuditLog.create({ data: { userId: adminId, eventType: 'SERVICE_FEE_CONFIG_UPDATED', details: { ...dto } } });
      return config;
    });
  }
  async boosts() {
    const [config, sponsorships, merchants] = await Promise.all([
      this.boostConfig(), this.db.merchantSponsorship.findMany({ take: 200, orderBy: { createdAt: 'desc' }, include: { merchant: { select: { businessName: true } } } }),
      this.db.businessProfile.findMany({ where: { accountStatus: 'ACTIVE', owner: { isActive: true } }, select: { id: true, businessName: true }, orderBy: { businessName: 'asc' }, take: 500 }),
    ]);
    return { config, sponsorships: sponsorships.map(s => ({ ...s, status: s.status === 'ACTIVE' && s.expiresAt <= new Date() ? 'EXPIRED' : s.status })), merchants };
  }
  async updateBoosts(dto: BoostConfigDto, adminId: string) {
    return this.db.runInTransaction('ReadCommitted', async tx => {
      const config = await tx.platformBoostConfig.update({ where: { id: BOOST_CONFIG_ID }, data: {
        ...dto, dailySponsorshipPriceTzs: dto.dailySponsorshipPriceTzs === undefined ? undefined : BigInt(dto.dailySponsorshipPriceTzs),
        weeklySponsorshipPriceTzs: dto.weeklySponsorshipPriceTzs === undefined ? undefined : BigInt(dto.weeklySponsorshipPriceTzs), updatedByAdminId: adminId,
      } });
      await tx.securityAuditLog.create({ data: { userId: adminId, eventType: 'SEARCH_BOOST_CONFIG_UPDATED', details: { ...dto } } });
      return config;
    });
  }
  async sponsorship(dto: SponsorshipDto, adminId: string) {
    const startsAt = new Date(dto.startsAt), expiresAt = new Date(dto.expiresAt);
    if (expiresAt <= startsAt) throw new BadRequestException('Expiry must be after the start.');
    return this.db.runInTransaction('ReadCommitted', async tx => {
      const merchant = await tx.businessProfile.findUnique({ where: { id: dto.businessProfileId }, include: { owner: true } });
      if (!merchant || merchant.accountStatus !== 'ACTIVE' || !merchant.owner.isActive) throw new BadRequestException('Merchant is not active.');
      const config = await tx.platformBoostConfig.findUniqueOrThrow({ where: { id: BOOST_CONFIG_ID } });
      if (dto.status === 'ACTIVE') {
        if (!config.isSponsoredBoostEnabled) throw new BadRequestException('Sponsored Boost is disabled.');
        const price = dto.tierCode === 'DAILY_BOOST' ? config.dailySponsorshipPriceTzs : dto.tierCode === 'WEEKLY_BOOST' ? config.weeklySponsorshipPriceTzs : 1n;
        if (BigInt(dto.amountPaidTzs) < price || expiresAt <= new Date()) throw new BadRequestException('Confirm payment and a valid expiry before activation.');
      }
      if (dto.sponsorshipId) {
        const prior = await tx.merchantSponsorship.findUnique({ where: { id: dto.sponsorshipId } });
        if (!prior || prior.businessProfileId !== dto.businessProfileId) throw new NotFoundException('Sponsorship not found.');
      }
      const { sponsorshipId, ...fields } = dto;
      const data = { ...fields, startsAt, expiresAt, amountPaidTzs: BigInt(dto.amountPaidTzs), approvedByAdminId: adminId };
      const result = sponsorshipId ? await tx.merchantSponsorship.update({ where: { id: sponsorshipId }, data }) : await tx.merchantSponsorship.create({ data });
      await tx.securityAuditLog.create({ data: { userId: adminId, eventType: 'MERCHANT_SPONSORSHIP_UPDATED', details: { sponsorshipId: result.id, ...dto } } });
      return result;
    });
  }
  async merchantId(userId: string, requestedId?: string | null) {
    const merchant = await this.db.businessProfile.findFirst({ where: { ownerUserId: userId, ...(requestedId ? { id: requestedId } : {}) }, select: { id: true } });
    if (!merchant) throw new ForbiddenException('Merchant account required.');
    return merchant.id;
  }
  async summary(id: string) {
    const [feeConfig, boostConfig, totals, sponsorships, plans] = await Promise.all([
      this.feeConfig(), this.boostConfig(), this.db.merchantServiceFeeEntry.aggregate({ where: { businessProfileId: id }, _sum: { totalFeeTzs: true }, _count: true }),
      this.db.merchantSponsorship.findMany({ where: { businessProfileId: id }, orderBy: { createdAt: 'desc' }, take: 30 }),
      this.sponsorshipPlans(),
    ]);
    return { feeConfig, boostConfig, accruedTotalTzs: (totals._sum.totalFeeTzs ?? 0n).toString(), orderCount: totals._count, sponsorships, plans };
  }
  async requestBoost(id: string, dto: BoostRequestDto) {
    const config = await this.boostConfig();
    if (!config.isSponsoredBoostEnabled) throw new BadRequestException('Sponsored Boost is disabled.');
    const weekly = dto.tierCode === 'WEEKLY_BOOST';
    const now = new Date();
    const request = await this.db.merchantSponsorship.create({ data: {
      businessProfileId: id, tierCode: dto.tierCode, amountPaidTzs: 0n, status: 'PENDING_PAYMENT',
      boostMultiplier: weekly ? config.weeklyBoostMultiplier : config.dailyBoostMultiplier,
      startsAt: now, expiresAt: new Date(now.getTime() + (weekly ? 7 : 1) * 86400000),
    } });
    return { ...request, quotedPriceTzs: (weekly ? config.weeklySponsorshipPriceTzs : config.dailySponsorshipPriceTzs).toString() };
  }

  async creditWallet(businessId: string, dto: AdminWalletCreditDto, adminId: string) {
    const amountTzs = BigInt(dto.amountTzs);
    if (amountTzs <= 0n) throw new BadRequestException('Credit amount must be greater than zero.');
    return this.db.runInTransaction('ReadCommitted', async tx => {
      const merchant = await tx.businessProfile.findUnique({
        where: { id: businessId },
        include: { owner: { select: { role: true } } },
      });
      if (!merchant || !['SUPPLIER', 'WHOLESALER', 'RETAILER'].includes(merchant.owner.role)) {
        throw new BadRequestException('Merchant account not found.');
      }
      const updated = await tx.businessProfile.update({
        where: { id: businessId },
        data: { serviceWalletBalanceTzs: { increment: amountTzs } },
      });
      await tx.merchantWalletTransaction.create({ data: {
        businessProfileId: businessId,
        txRef: createWalletTxRef('ADM'),
        txType: 'ADMIN_CREDIT',
        purpose: 'WALLET_TOPUP',
        baseAmountTzs: amountTzs,
        gatewayFeeTzs: 0n,
        totalChargedTzs: amountTzs,
        mnoNetwork: null,
        payerPhoneE164: null,
        status: 'COMPLETED',
        completedAt: new Date(),
        metadata: {
          source: 'SUPER_ADMIN_CREDIT',
          grantedByAdminId: adminId,
          reason: dto.reason?.trim() ?? null,
        },
      } });
      await tx.securityAuditLog.create({ data: {
        userId: adminId,
        eventType: 'MERCHANT_WALLET_ADMIN_CREDIT',
        details: { businessId, amountTzs: amountTzs.toString(), reason: dto.reason?.trim() ?? null },
      } });
      await tx.financialAuditLog.create({ data: {
        actorUserId: adminId,
        sellerBusinessId: businessId,
        eventType: 'MERCHANT_WALLET_ADMIN_CREDIT',
        amountTzs,
        newState: 'COMPLETED',
        details: { businessName: merchant.businessName, reason: dto.reason?.trim() ?? null },
      } });
      return {
        businessProfileId: businessId,
        walletBalanceTzs: updated.serviceWalletBalanceTzs,
        creditedTzs: amountTzs,
      };
    });
  }
}
