import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, UserRole } from '@prisma/client';
import { AuthenticatedUser, TenantContext } from '@common/security/auth.types';
import { PrismaService } from '@database/prisma.service';
import {
  AttachMerchantDriverDto,
  FleetCapacitySettingsDto,
  UpdateMerchantDriverDto,
} from './fleet.dto';

@Injectable()
export class MerchantFleetService {
  constructor(private readonly db: PrismaService) {}

  async merchantId(user: AuthenticatedUser, tenant?: TenantContext) {
    const merchant = await this.db.businessProfile.findFirst({
      where: {
        ownerUserId: user.sub,
        ...(tenant?.businessId ? { id: tenant.businessId } : {}),
      },
      select: { id: true },
    });
    if (!merchant) throw new ForbiddenException('Merchant account required.');
    return merchant.id;
  }

  async searchDrivers(user: AuthenticatedUser, query: string, tenant?: TenantContext) {
    const businessProfileId = await this.merchantId(user, tenant);
    const q = query.trim();
    if (q.length < 2 || q.length > 80) {
      throw new BadRequestException('Search term must be 2–80 characters.');
    }
    const drivers = await this.db.user.findMany({
      where: {
        role: UserRole.DRIVER,
        isActive: true,
        OR: [
          { fullName: { contains: q, mode: 'insensitive' } },
          { phoneE164: { contains: q } },
        ],
      },
      select: { id: true, fullName: true, phoneE164: true },
      orderBy: { fullName: 'asc' },
      take: 50,
    });
    const attached = await this.db.merchantDriverLink.findMany({
      where: { businessProfileId, driverUserId: { in: drivers.map((driver) => driver.id) } },
    });
    const byDriver = new Map(attached.map((link) => [link.driverUserId, link]));
    return drivers.map((driver) => ({
      ...driver,
      linkId: byDriver.get(driver.id)?.id ?? null,
      vehicleType: byDriver.get(driver.id)?.vehicleType ?? null,
      maxCartonCapacity: byDriver.get(driver.id)?.maxCartonCapacity ?? null,
      fleetStatus: byDriver.get(driver.id)?.fleetStatus ?? null,
    }));
  }

  async listFleet(user: AuthenticatedUser, tenant?: TenantContext) {
    const businessProfileId = await this.merchantId(user, tenant);
    const [links, profile] = await Promise.all([
      this.db.merchantDriverLink.findMany({
        where: { businessProfileId, fleetStatus: { not: 'REMOVED' } },
        include: { driver: { select: { id: true, fullName: true, phoneE164: true, isActive: true } } },
        orderBy: { createdAt: 'desc' },
      }),
      this.db.businessProfile.findUniqueOrThrow({
        where: { id: businessProfileId },
        select: { vehicleCapacityPresets: true, defaultUnassignedBatchMaxCartons: true },
      }),
    ]);
    return {
      drivers: links,
      vehicleCapacityPresets: profile.vehicleCapacityPresets,
      defaultUnassignedBatchMaxCartons: profile.defaultUnassignedBatchMaxCartons,
    };
  }

  async attach(user: AuthenticatedUser, dto: AttachMerchantDriverDto, tenant?: TenantContext) {
    const businessProfileId = await this.merchantId(user, tenant);
    const driver = await this.db.user.findFirst({
      where: { id: dto.driverUserId, role: UserRole.DRIVER, isActive: true },
      select: { id: true },
    });
    if (!driver) throw new NotFoundException('Registered driver not found.');
    const presets = await this.db.businessProfile.findUniqueOrThrow({
      where: { id: businessProfileId },
      select: { vehicleCapacityPresets: true },
    });
    const preset = (presets.vehicleCapacityPresets as Record<string, unknown>)[dto.vehicleType ?? 'BODA'];
    const capacity = dto.maxCartonCapacity ?? (typeof preset === 'number' ? preset : 10);
    return this.db.merchantDriverLink.upsert({
      where: {
        businessProfileId_driverUserId: { businessProfileId, driverUserId: dto.driverUserId },
      },
      create: {
        businessProfileId,
        driverUserId: dto.driverUserId,
        vehicleType: dto.vehicleType ?? 'BODA',
        maxCartonCapacity: capacity,
        plateNumber: dto.plateNumber?.trim() || null,
        fleetStatus: dto.fleetStatus ?? 'ACTIVE',
      },
      update: {
        vehicleType: dto.vehicleType ?? 'BODA',
        maxCartonCapacity: capacity,
        plateNumber: dto.plateNumber?.trim() || null,
        fleetStatus: dto.fleetStatus ?? 'ACTIVE',
      },
      include: { driver: { select: { id: true, fullName: true, phoneE164: true, isActive: true } } },
    });
  }

  async update(user: AuthenticatedUser, linkId: string, dto: UpdateMerchantDriverDto, tenant?: TenantContext) {
    const businessProfileId = await this.merchantId(user, tenant);
    const link = await this.db.merchantDriverLink.findFirst({
      where: { id: linkId, businessProfileId },
    });
    if (!link) throw new NotFoundException('Fleet driver not found.');
    return this.db.merchantDriverLink.update({
      where: { id: linkId },
      data: {
        ...(dto.vehicleType ? { vehicleType: dto.vehicleType } : {}),
        ...(dto.maxCartonCapacity !== undefined ? { maxCartonCapacity: dto.maxCartonCapacity } : {}),
        ...(dto.plateNumber !== undefined ? { plateNumber: dto.plateNumber.trim() || null } : {}),
        ...(dto.fleetStatus ? { fleetStatus: dto.fleetStatus } : {}),
        ...(dto.isDriverOnline !== undefined ? { isDriverOnline: dto.isDriverOnline } : {}),
      },
      include: { driver: { select: { id: true, fullName: true, phoneE164: true, isActive: true } } },
    });
  }

  async capacitySettings(user: AuthenticatedUser, dto: FleetCapacitySettingsDto, tenant?: TenantContext) {
    const businessProfileId = await this.merchantId(user, tenant);
    return this.db.businessProfile.update({
      where: { id: businessProfileId },
      data: {
        defaultUnassignedBatchMaxCartons: dto.defaultUnassignedBatchMaxCartons,
        ...(dto.vehicleCapacityPresets
          ? { vehicleCapacityPresets: dto.vehicleCapacityPresets as unknown as Prisma.InputJsonValue }
          : {}),
      },
      select: { vehicleCapacityPresets: true, defaultUnassignedBatchMaxCartons: true },
    });
  }

  async getShift(driverUserId: string) {
    const link = await this.db.merchantDriverLink.findFirst({
      where: { driverUserId, fleetStatus: 'ACTIVE' },
      select: { isDriverOnline: true },
      orderBy: { updatedAt: 'desc' },
    });
    // Drivers not yet attached to a Merchant fleet are considered online by default.
    return { driverUserId, isDriverOnline: link?.isDriverOnline ?? true };
  }

  async setShift(driverUserId: string, isDriverOnline: boolean) {
    const updated = await this.db.merchantDriverLink.updateMany({
      where: { driverUserId },
      data: { isDriverOnline },
    });
    return { driverUserId, isDriverOnline, updatedFleetLinks: updated.count };
  }
}
