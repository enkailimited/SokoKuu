import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '@database/prisma.service';
import { CreateDeliveryZoneDto, UpdateDeliveryZoneDto } from './delivery-zones.dto';
import { resolveDeliveryZone } from './zone-resolution';

@Injectable()
export class DeliveryZonesService {
  constructor(private readonly db: PrismaService) {}

  list() {
    return this.db.deliveryZone.findMany({ orderBy: [{ isActive: 'desc' }, { name: 'asc' }] });
  }

  async create(dto: CreateDeliveryZoneDto, adminUserId: string) {
    try {
      const zone = await this.db.deliveryZone.create({
        data: {
          code: dto.code.trim().toUpperCase(),
          name: dto.name.trim(),
          country: dto.country?.trim() || 'Tanzania',
          region: dto.region?.trim() || 'Dar es Salaam',
          district: dto.district?.trim() || null,
          centerLatitude: dto.centerLatitude,
          centerLongitude: dto.centerLongitude,
          radiusKm: dto.radiusKm ?? 5,
          coveredWards: dto.coveredWards ?? [],
          coveredStreets: dto.coveredStreets ?? [],
          geoEstimateSource: dto.geoEstimateSource ?? 'MANUAL',
          isActive: dto.isActive ?? true,
        },
      });
      await this.audit(adminUserId, 'DELIVERY_ZONE_CREATED', { zoneId: zone.id, code: zone.code });
      return zone;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Delivery zone code already exists.');
      }
      throw error;
    }
  }

  async update(id: string, dto: UpdateDeliveryZoneDto, adminUserId: string) {
    const existing = await this.db.deliveryZone.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Delivery zone not found.');
    const zone = await this.db.deliveryZone.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.country !== undefined ? { country: dto.country.trim() || 'Tanzania' } : {}),
        ...(dto.region !== undefined ? { region: dto.region.trim() } : {}),
        ...(dto.district !== undefined ? { district: dto.district.trim() || null } : {}),
        ...(dto.centerLatitude !== undefined ? { centerLatitude: dto.centerLatitude } : {}),
        ...(dto.centerLongitude !== undefined ? { centerLongitude: dto.centerLongitude } : {}),
        ...(dto.radiusKm !== undefined ? { radiusKm: dto.radiusKm } : {}),
        ...(dto.coveredWards !== undefined ? { coveredWards: dto.coveredWards } : {}),
        ...(dto.coveredStreets !== undefined ? { coveredStreets: dto.coveredStreets } : {}),
        ...(dto.geoEstimateSource !== undefined ? { geoEstimateSource: dto.geoEstimateSource } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
      },
    });
    await this.audit(adminUserId, 'DELIVERY_ZONE_UPDATED', { zoneId: id, changes: dto });
    return zone;
  }

  resolve(latitude: number, longitude: number, ward?: string, district?: string) {
    return resolveDeliveryZone(this.db, { latitude, longitude, ward, district });
  }

  private async audit(adminUserId: string, eventType: string, details: Record<string, unknown>) {
    await this.db.securityAuditLog.create({
      data: { userId: adminUserId, eventType, details: details as Prisma.InputJsonValue },
    });
  }
}
