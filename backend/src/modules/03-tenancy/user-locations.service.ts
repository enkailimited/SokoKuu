import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '@database/prisma.service';
import { RoutePinPointDto } from '@common/dto/geo-capture.dto';
import {
  CreateUserSavedLocationDto,
  UpdateUserSavedLocationDto,
} from './dto/user-locations.dto';
import { resolveDeliveryZone } from '@modules/16-platform-admin/zone-resolution';

export function normalizeSavedRoutePinPoints(points?: RoutePinPointDto[]) {
  if (!Array.isArray(points)) return [];
  return points
    .map((point, index) => ({
      step: Number(point.step ?? index + 1),
      title: String(point.title ?? '').slice(0, 240),
      instruction: String(point.instruction ?? '').slice(0, 500),
      latitude: Number(point.latitude),
      longitude: Number(point.longitude),
      capturedAt: point.capturedAt ?? new Date().toISOString(),
    }))
    .filter((point) => Number.isFinite(point.latitude) && Number.isFinite(point.longitude))
    .sort((a, b) => a.step - b.step)
    .map((point, index) => ({ ...point, step: index + 1 }));
}

@Injectable()
export class UserLocationsService {
  constructor(private readonly prismaService: PrismaService) {}

  private serialize(location: any) {
    return {
      locationId: location.id,
      userId: location.userId,
      businessProfileId: location.businessProfileId,
      label: location.label,
      locationType: location.locationType,
      zoneWard: location.zoneWard,
      mainRoadName: location.mainRoadName,
      latitude: location.latitude,
      longitude: location.longitude,
      deliveryZoneId: location.deliveryZoneId ?? null,
      deliveryZoneName: location.deliveryZone?.name ?? null,
      routePinPoints: normalizeSavedRoutePinPoints(
        (location.routePinPoints as unknown as RoutePinPointDto[]) ?? [],
      ),
      isDefault: location.isDefault,
      gpsCaptured: true,
      routePinPointCount: normalizeSavedRoutePinPoints(
        (location.routePinPoints as unknown as RoutePinPointDto[]) ?? [],
      ).length,
      createdAtEat: location.createdAt?.toISOString?.() ?? null,
      updatedAtEat: location.updatedAt?.toISOString?.() ?? null,
    };
  }

  async list(userId: string) {
    const locations = await this.prismaService.userSavedLocation.findMany({
      where: { userId },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
      include: { deliveryZone: { select: { name: true } } },
    });
    return {
      count: locations.length,
      locations: locations.map((location) => this.serialize(location)),
    };
  }

  private async resolveBusinessProfileId(userId: string, requested?: string) {
    if (requested) {
      const owned = await this.prismaService.businessProfile.findFirst({
        where: { id: requested, ownerUserId: userId },
        select: { id: true },
      });
      if (!owned) {
        throw new ForbiddenException('Hakuna ruhusa ya kuhifadhi eneo kwa biashara hii.');
      }
      return owned.id;
    }
    const first = await this.prismaService.businessProfile.findFirst({
      where: { ownerUserId: userId },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    });
    return first?.id ?? null;
  }

  private async syncMerchantDefault(
    tx: Prisma.TransactionClient,
    businessProfileId: string | null,
    location: { latitude: number; longitude: number; zoneWard: string; routePinPoints: RoutePinPointDto[] },
  ) {
    if (!businessProfileId) return;
    await tx.businessProfile.update({
      where: { id: businessProfileId },
      data: {
        latitude: location.latitude,
        longitude: location.longitude,
        wardName: location.zoneWard,
        routeWaypoints: location.routePinPoints.map((point) => ({
          step: point.step,
          label: point.title,
          hint: point.instruction ?? '',
          lat: point.latitude,
          lng: point.longitude,
        })) as unknown as Prisma.InputJsonValue,
      },
    });
  }

  async create(userId: string, dto: CreateUserSavedLocationDto) {
    const businessProfileId = await this.resolveBusinessProfileId(userId, dto.businessProfileId);
    const pinPoints = normalizeSavedRoutePinPoints(dto.routePinPoints);
    const zoneWard = dto.zoneWard?.trim() || 'Kivule';
    const mainRoadName = dto.mainRoadName?.trim() || '';

    const existingCount = await this.prismaService.userSavedLocation.count({ where: { userId } });
    const makeDefault = dto.isDefault === true || existingCount === 0;
    const zone = await resolveDeliveryZone(this.prismaService, {
      latitude: dto.latitude,
      longitude: dto.longitude,
      ward: zoneWard,
    });

    return this.prismaService.$transaction(async (tx) => {
      if (makeDefault) {
        await tx.userSavedLocation.updateMany({
          where: { userId, isDefault: true },
          data: { isDefault: false },
        });
      }

      const created = await tx.userSavedLocation.create({
        data: {
          userId,
          businessProfileId,
          label: dto.label.trim(),
          locationType: dto.locationType,
          zoneWard,
          mainRoadName,
          latitude: dto.latitude,
          longitude: dto.longitude,
          routePinPoints: pinPoints as unknown as Prisma.InputJsonValue,
          isDefault: makeDefault,
          deliveryZoneId: zone?.id ?? null,
        },
      });

      await tx.$executeRaw`
        UPDATE user_saved_locations
           SET location = ST_SetSRID(ST_MakePoint(${dto.longitude}::double precision, ${dto.latitude}::double precision), 4326)::geography,
               updated_at = NOW()
         WHERE id = ${created.id}::uuid
      `;

      if (makeDefault) {
        await this.syncMerchantDefault(tx, businessProfileId, {
          latitude: dto.latitude,
          longitude: dto.longitude,
          zoneWard,
          routePinPoints: pinPoints,
        });
      }

      return this.serialize(created);
    });
  }

  async update(userId: string, locationId: string, dto: UpdateUserSavedLocationDto) {
    const existing = await this.prismaService.userSavedLocation.findFirst({
      where: { id: locationId, userId },
    });
    if (!existing) {
      throw new NotFoundException(`Eneo lililohifadhiwa ${locationId} halikupatikana.`);
    }

    const latitude = dto.latitude ?? existing.latitude;
    const longitude = dto.longitude ?? existing.longitude;
    const zoneWard = dto.zoneWard?.trim() || existing.zoneWard;
    const mainRoadName = dto.mainRoadName?.trim() ?? existing.mainRoadName;
    const pinPoints = normalizeSavedRoutePinPoints(
      (dto.routePinPoints as unknown as RoutePinPointDto[]) ??
        (existing.routePinPoints as unknown as RoutePinPointDto[]),
    );
    const zone = await resolveDeliveryZone(this.prismaService, {
      latitude,
      longitude,
      ward: zoneWard,
    });

    return this.prismaService.$transaction(async (tx) => {
      if (dto.isDefault === true) {
        await tx.userSavedLocation.updateMany({
          where: { userId, isDefault: true, id: { not: locationId } },
          data: { isDefault: false },
        });
      }

      const updated = await tx.userSavedLocation.update({
        where: { id: locationId },
        data: {
          label: dto.label?.trim() ?? existing.label,
          locationType: dto.locationType ?? existing.locationType,
          zoneWard,
          mainRoadName,
          latitude,
          longitude,
          routePinPoints: pinPoints as unknown as Prisma.InputJsonValue,
          isDefault: dto.isDefault ?? existing.isDefault,
          deliveryZoneId: zone?.id ?? null,
        },
      });

      await tx.$executeRaw`
        UPDATE user_saved_locations
           SET location = ST_SetSRID(ST_MakePoint(${longitude}::double precision, ${latitude}::double precision), 4326)::geography,
               updated_at = NOW()
         WHERE id = ${locationId}::uuid
      `;

      if (updated.isDefault) {
        await this.syncMerchantDefault(tx, updated.businessProfileId, {
          latitude,
          longitude,
          zoneWard,
          routePinPoints: pinPoints,
        });
      }

      return this.serialize(updated);
    });
  }

  async remove(userId: string, locationId: string) {
    const existing = await this.prismaService.userSavedLocation.findFirst({
      where: { id: locationId, userId },
      select: { id: true, isDefault: true },
    });
    if (!existing) {
      throw new NotFoundException(`Eneo lililohifadhiwa ${locationId} halikupatikana.`);
    }

    return this.prismaService.$transaction(async (tx) => {
      await tx.userSavedLocation.delete({ where: { id: locationId } });
      if (existing.isDefault) {
        const next = await tx.userSavedLocation.findFirst({
          where: { userId },
          orderBy: { createdAt: 'desc' },
          select: { id: true },
        });
        if (next) {
          await tx.userSavedLocation.update({
            where: { id: next.id },
            data: { isDefault: true },
          });
        }
      }
      return { deleted: true, locationId };
    });
  }
}
