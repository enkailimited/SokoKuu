import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '@database/prisma.service';
import { CreateDeliveryZoneDto, UpdateDeliveryZoneDto } from './delivery-zones.dto';
import { haversineKm, normalizeZoneText, resolveDeliveryZone } from './zone-resolution';

export type ZoneOrderMatchReason =
  | 'ASSIGNED'
  | 'SAVED_LOCATION'
  | 'WARD'
  | 'PROXIMITY'
  | 'SELLER_WARD'
  | 'SELLER_PROXIMITY';

export type ZoneOrderCoordinate = { latitude: number; longitude: number };

export type ZoneOrderMapMerchant = {
  businessProfileId: string;
  businessName: string;
  smsShortCode: string;
  tier: string;
  ownerFullName: string;
  ward: string;
  district: string;
  latitude: number;
  longitude: number;
  orderCount: number;
};

export type ZoneOrderMapOrder = {
  id: string;
  orderRef: string;
  status: string;
  placedAt: string;
  expectedTotalTzs: string;
  deliveryFeeTzs: string;
  buyer: { userId: string; fullName: string; phoneE164: string | null };
  merchant: Omit<ZoneOrderMapMerchant, 'orderCount'>;
  driver: { userId: string; fullName: string } | null;
  pin: (ZoneOrderCoordinate & { source: 'CUSTOMER' | 'MERCHANT' }) | null;
  destination: {
    savedLocationId: string;
    label: string;
    zoneWard: string;
    mainRoadName: string;
    latitude: number;
    longitude: number;
  } | null;
  matchReason: ZoneOrderMatchReason;
  distanceKm: number | null;
};

export type ZoneOrderMapResponse = {
  zone: {
    id: string;
    code: string;
    name: string;
    region: string;
    district: string | null;
    centerLatitude: number;
    centerLongitude: number;
    radiusKm: number;
    coveredWards: string[];
    coveredStreets: string[];
  };
  summary: { orderCount: number; merchantCount: number; gpsPinnedCount: number };
  merchants: ZoneOrderMapMerchant[];
  orders: ZoneOrderMapOrder[];
  groups: Array<{ merchant: ZoneOrderMapMerchant; orders: ZoneOrderMapOrder[] }>;
};

const coordinate = (latitude: unknown, longitude: unknown): ZoneOrderCoordinate | null => {
  const lat = Number(latitude);
  const lng = Number(longitude);
  return Number.isFinite(lat) && Number.isFinite(lng) ? { latitude: lat, longitude: lng } : null;
};

@Injectable()
export class DeliveryZonesService {
  constructor(private readonly db: PrismaService) {}

  list() {
    return this.db.deliveryZone.findMany({ orderBy: [{ isActive: 'desc' }, { name: 'asc' }] });
  }

  listActive() {
    return this.db.deliveryZone.findMany({
      where: { isActive: true },
      orderBy: { name: 'asc' },
      select: {
        id: true,
        code: true,
        name: true,
        region: true,
        district: true,
        centerLatitude: true,
        centerLongitude: true,
        radiusKm: true,
        coveredWards: true,
        coveredStreets: true,
        isActive: true,
      },
    });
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

  /**
   * All orders that belong to a zone, with the Merchant (seller) and the buyer
   * who placed each order. Customer saved coordinates pin the order on the
   * map; the Merchant's BusinessProfile coordinates pin the shop. Matching
   * mirrors zone resolution: explicit zone links, then ward, then radius.
   */
  async getOrderMap(zoneId: string): Promise<ZoneOrderMapResponse> {
    const zone = await this.db.deliveryZone.findUnique({ where: { id: zoneId } });
    if (!zone) throw new NotFoundException('Delivery zone not found.');

    const wards = (zone.coveredWards ?? []).map(normalizeZoneText).filter(Boolean);
    const latitudeSpan = zone.radiusKm / 111.32;
    const longitudeSpan =
      zone.radiusKm / (111.32 * Math.cos((zone.centerLatitude * Math.PI) / 180));
    const minLatitude = zone.centerLatitude - latitudeSpan;
    const maxLatitude = zone.centerLatitude + latitudeSpan;
    const minLongitude = zone.centerLongitude - longitudeSpan;
    const maxLongitude = zone.centerLongitude + longitudeSpan;
    const coveredWards = zone.coveredWards ?? [];

    const rows = await this.db.order.findMany({
      where: {
        OR: [
          { deliveryZoneId: zoneId },
          { savedLocation: { deliveryZoneId: zoneId } },
          ...(wards.length > 0
            ? [
                { deliveryZoneWard: { in: coveredWards, mode: 'insensitive' as const } },
                {
                  savedLocation: {
                    zoneWard: { in: coveredWards, mode: 'insensitive' as const },
                  },
                },
                { seller: { ward: { in: coveredWards, mode: 'insensitive' as const } } },
              ]
            : []),
          {
            savedLocation: {
              latitude: { gte: minLatitude, lte: maxLatitude },
              longitude: { gte: minLongitude, lte: maxLongitude },
            },
          },
          {
            seller: {
              latitude: { gte: minLatitude, lte: maxLatitude },
              longitude: { gte: minLongitude, lte: maxLongitude },
            },
          },
        ],
      },
      select: {
        id: true,
        orderRef: true,
        status: true,
        placedAt: true,
        expectedTotalTzs: true,
        deliveryFeeTzs: true,
        deliveryZoneWard: true,
        deliveryZoneId: true,
        buyer: { select: { id: true, fullName: true, phoneE164: true } },
        seller: {
          select: {
            id: true,
            businessName: true,
            smsShortCode: true,
            tier: true,
            ward: true,
            district: true,
            latitude: true,
            longitude: true,
            owner: { select: { fullName: true } },
          },
        },
        driver: { select: { id: true, fullName: true } },
        savedLocation: {
          select: {
            id: true,
            label: true,
            zoneWard: true,
            mainRoadName: true,
            latitude: true,
            longitude: true,
            deliveryZoneId: true,
          },
        },
      },
      orderBy: { placedAt: 'desc' },
    });

    const center = {
      latitude: zone.centerLatitude,
      longitude: zone.centerLongitude,
    };
    const merchants = new Map<string, ZoneOrderMapMerchant>();
    const orders: ZoneOrderMapOrder[] = [];

    for (const row of rows) {
      const customerPoint = row.savedLocation
        ? coordinate(row.savedLocation.latitude, row.savedLocation.longitude)
        : null;
      const sellerPoint = coordinate(row.seller.latitude, row.seller.longitude);
      const referencePoint = customerPoint ?? sellerPoint;
      const distanceKm = referencePoint ? haversineKm(center, referencePoint) : null;

      let matchReason: ZoneOrderMatchReason | null = null;
      if (row.deliveryZoneId === zoneId) matchReason = 'ASSIGNED';
      else if (row.savedLocation?.deliveryZoneId === zoneId) matchReason = 'SAVED_LOCATION';
      else if (
        wards.includes(normalizeZoneText(row.savedLocation?.zoneWard)) ||
        wards.includes(normalizeZoneText(row.deliveryZoneWard))
      ) {
        matchReason = 'WARD';
      } else if (customerPoint && distanceKm !== null && distanceKm <= zone.radiusKm) {
        matchReason = 'PROXIMITY';
      } else if (wards.includes(normalizeZoneText(row.seller.ward))) {
        matchReason = 'SELLER_WARD';
      } else if (sellerPoint && distanceKm !== null && distanceKm <= zone.radiusKm) {
        matchReason = 'SELLER_PROXIMITY';
      }
      if (!matchReason) continue;

      const merchant: Omit<ZoneOrderMapMerchant, 'orderCount'> = {
        businessProfileId: row.seller.id,
        businessName: row.seller.businessName,
        smsShortCode: row.seller.smsShortCode,
        tier: String(row.seller.tier),
        ownerFullName: row.seller.owner.fullName,
        ward: row.seller.ward,
        district: row.seller.district,
        latitude: sellerPoint?.latitude ?? 0,
        longitude: sellerPoint?.longitude ?? 0,
      };
      const existingMerchant = merchants.get(merchant.businessProfileId);
      if (existingMerchant) {
        existingMerchant.orderCount += 1;
      } else {
        merchants.set(merchant.businessProfileId, { ...merchant, orderCount: 1 });
      }

      orders.push({
        id: row.id,
        orderRef: row.orderRef,
        status: String(row.status),
        placedAt: row.placedAt.toISOString(),
        expectedTotalTzs: BigInt(row.expectedTotalTzs).toString(),
        deliveryFeeTzs: BigInt(row.deliveryFeeTzs).toString(),
        buyer: {
          userId: row.buyer.id,
          fullName: row.buyer.fullName,
          phoneE164: row.buyer.phoneE164,
        },
        merchant,
        driver: row.driver ? { userId: row.driver.id, fullName: row.driver.fullName } : null,
        pin: customerPoint
          ? { ...customerPoint, source: 'CUSTOMER' }
          : sellerPoint
            ? { ...sellerPoint, source: 'MERCHANT' }
            : null,
        destination: row.savedLocation
          ? {
              savedLocationId: row.savedLocation.id,
              label: row.savedLocation.label,
              zoneWard: row.savedLocation.zoneWard,
              mainRoadName: row.savedLocation.mainRoadName,
              latitude: row.savedLocation.latitude,
              longitude: row.savedLocation.longitude,
            }
          : null,
        matchReason,
        distanceKm,
      });
    }

    const merchantRows = [...merchants.values()].sort(
      (a, b) => b.orderCount - a.orderCount || a.businessName.localeCompare(b.businessName),
    );
    const groups = merchantRows.map((merchant) => ({
      merchant,
      orders: orders.filter((order) => order.merchant.businessProfileId === merchant.businessProfileId),
    }));

    return {
      zone: {
        id: zone.id,
        code: zone.code,
        name: zone.name,
        region: zone.region,
        district: zone.district,
        centerLatitude: zone.centerLatitude,
        centerLongitude: zone.centerLongitude,
        radiusKm: zone.radiusKm,
        coveredWards: zone.coveredWards ?? [],
        coveredStreets: zone.coveredStreets ?? [],
      },
      summary: {
        orderCount: orders.length,
        merchantCount: merchantRows.length,
        gpsPinnedCount: orders.filter((order) => order.pin !== null).length,
      },
      merchants: merchantRows,
      orders,
      groups,
    };
  }

  private async audit(adminUserId: string, eventType: string, details: Record<string, unknown>) {
    await this.db.securityAuditLog.create({
      data: { userId: adminUserId, eventType, details: details as Prisma.InputJsonValue },
    });
  }
}
