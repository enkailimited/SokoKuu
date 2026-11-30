import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuthenticatedUser, TenantContext } from '@common/security/auth.types';
import { RoutePinPointDto } from '@common/dto/geo-capture.dto';
import { PrismaService } from '@database/prisma.service';
import { CreateRouteBatchDto } from './dto/route-batches.dto';

function haversineMeters(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) {
  const toRad = (value: number) => (value * Math.PI) / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLng = toRad(b.longitude - a.longitude);
  const lat1 = toRad(a.latitude);
  const lat2 = toRad(b.latitude);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
}

function normalizePinPoints(value: unknown): RoutePinPointDto[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((point: any, index: number) => ({
      step: Number(point?.step ?? index + 1),
      title: String(point?.title ?? point?.label ?? 'Alama ya njia').slice(0, 240),
      instruction: String(point?.instruction ?? point?.hint ?? '').slice(0, 500),
      latitude: Number(point?.latitude ?? point?.lat),
      longitude: Number(point?.longitude ?? point?.lng),
      capturedAt: point?.capturedAt ?? null,
    }))
    .filter((point) => Number.isFinite(point.latitude) && Number.isFinite(point.longitude))
    .sort((a, b) => a.step - b.step)
    .map((point, index) => ({ ...point, step: index + 1 }));
}

// The map must show the same nearest-neighbour stop order that was calculated
// when the batch was created, not the arbitrary database insertion order.
function orderStopsNearestNeighbour<T extends { destination: any }>(
  stops: T[],
  origin: { latitude: number; longitude: number },
): T[] {
  const remaining = [...stops];
  const ordered: T[] = [];
  let cursor = origin;
  while (remaining.length > 0) {
    let bestIndex = 0;
    let bestDistance = Number.POSITIVE_INFINITY;
    remaining.forEach((candidate, index) => {
      const target = candidate.destination ?? origin;
      const distance = haversineMeters(cursor, target);
      if (distance < bestDistance) {
        bestDistance = distance;
        bestIndex = index;
      }
    });
    const [chosen] = remaining.splice(bestIndex, 1);
    ordered.push(chosen);
    if (chosen.destination) cursor = chosen.destination;
  }
  return ordered;
}

@Injectable()
export class MerchantRouteBatchesService {
  constructor(private readonly prismaService: PrismaService) {}

  private async resolveSellerBusinessId(user: AuthenticatedUser, tenantContext?: TenantContext) {
    const sellerBusinessId = tenantContext?.businessId ?? null;
    if (sellerBusinessId) return sellerBusinessId;
    const owned = await this.prismaService.businessProfile.findFirst({
      where: { ownerUserId: user.sub },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    });
    if (!owned) {
      throw new ForbiddenException('Hakuna wasifu wa Merchant uliopatikana kwa akaunti hii.');
    }
    return owned.id;
  }

  private dateBounds(date: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new BadRequestException('date lazima iwe katika muundo wa YYYY-MM-DD.');
    }
    return {
      dayStart: new Date(`${date}T00:00:00.000Z`),
      dayEnd: new Date(`${date}T23:59:59.999Z`),
      scheduled: new Date(`${date}T00:00:00.000Z`),
    };
  }

  private async findZoneOrders(sellerBusinessId: string, date: string, orderIds?: string[]) {
    const { dayStart, dayEnd, scheduled } = this.dateBounds(date);
    return this.prismaService.order.findMany({
      where: {
        sellerBusinessId,
        status: { in: ['PLACED', 'DISPATCHED'] as any },
        ...(orderIds ? { id: { in: orderIds } } : {}),
        OR: [
          { scheduledDeliveryDate: { equals: scheduled } as any },
          { scheduledDeliveryDate: null as any, placedAt: { gte: dayStart, lte: dayEnd } },
        ],
      } as any,
      include: {
        buyer: { select: { id: true, fullName: true, phoneE164: true } },
        items: { select: { quantity: true } },
        savedLocation: true,
      },
      orderBy: { placedAt: 'asc' },
    });
  }

  private destinationOf(order: any) {
    const location = order.savedLocation;
    if (!location) return null;
    return {
      locationId: location.id,
      label: location.label,
      zoneWard: location.zoneWard,
      mainRoadName: location.mainRoadName,
      latitude: location.latitude,
      longitude: location.longitude,
      routePinPoints: normalizePinPoints(location.routePinPoints),
    };
  }

  async getZoneRouteBatches(date: string, user: AuthenticatedUser, tenantContext?: TenantContext) {
    const sellerBusinessId = await this.resolveSellerBusinessId(user, tenantContext);
    const orders = await this.findZoneOrders(sellerBusinessId, date);
    const seller = await this.prismaService.businessProfile.findUnique({
      where: { id: sellerBusinessId },
      select: { id: true, businessName: true, latitude: true, longitude: true, wardName: true },
    });

    const groups = new Map<string, any[]>();
    for (const order of orders) {
      const zone = order.deliveryZoneWard?.trim() || this.destinationOf(order)?.zoneWard || 'Eneo lisilotajwa';
      const bucket = groups.get(zone) ?? [];
      bucket.push(order);
      groups.set(zone, bucket);
    }

    const zones = Array.from(groups.entries())
      .map(([zone, zoneOrders]) => {
        const totalTzs = zoneOrders.reduce((sum, order) => sum + Number(order.expectedTotalTzs ?? 0), 0);
        const packages = zoneOrders.reduce(
          (sum, order) =>
            sum + order.items.reduce((inner: number, item: any) => inner + Number(item.quantity ?? 0), 0),
          0,
        );
        const stops = zoneOrders.map((order) => {
          const destination = this.destinationOf(order);
          return {
            orderId: order.id,
            orderRef: order.orderRef,
            status: order.status,
            buyerName: order.buyer?.fullName ?? null,
            buyerPhoneE164: order.buyer?.phoneE164 ?? null,
            expectedTotalTzs: Number(order.expectedTotalTzs ?? 0),
            destination,
            hasGpsPin: Boolean(destination),
            routePinPointCount: destination?.routePinPoints.length ?? 0,
            scheduledDeliveryDate: order.scheduledDeliveryDate
              ? new Date(order.scheduledDeliveryDate).toISOString().slice(0, 10)
              : null,
          };
        });
        return {
          zoneWard: zone,
          orderCount: zoneOrders.length,
          totalTzs,
          packages,
          gpsPinnedOrders: stops.filter((stop) => stop.hasGpsPin).length,
          stops,
        };
      })
      .sort((a, b) => b.orderCount - a.orderCount || b.totalTzs - a.totalTzs);

    return {
      date,
      sellerBusinessId,
      sellerName: seller?.businessName ?? null,
      origin: seller
        ? {
            latitude: Number(seller.latitude),
            longitude: Number(seller.longitude),
            zoneWard: seller.wardName ?? null,
          }
        : null,
      zoneCount: zones.length,
      totalOrders: orders.length,
      zones,
    };
  }

  async createRouteBatch(
    dto: CreateRouteBatchDto,
    user: AuthenticatedUser,
    tenantContext?: TenantContext,
  ) {
    const sellerBusinessId = await this.resolveSellerBusinessId(user, tenantContext);
    const { scheduled } = this.dateBounds(dto.date);
    const orders = await this.findZoneOrders(sellerBusinessId, dto.date, dto.orderIds);

    if (orders.length === 0) {
      return {
        created: false,
        message: 'Hakuna oda zilizochaguliwa kwa kanda na tarehe hii.',
        date: dto.date,
        zoneWard: dto.deliveryZoneWard,
      };
    }

    const seller = await this.prismaService.businessProfile.findUnique({
      where: { id: sellerBusinessId },
      select: { latitude: true, longitude: true },
    });
    const origin = {
      latitude: Number(seller?.latitude ?? -6.7924),
      longitude: Number(seller?.longitude ?? 39.2083),
    };

    // Nearest-neighbour sequence from the Merchant origin (PostGIS coordinates
    // are already verified by the saved-location GPS builder).
    const remaining = orders.map((order) => ({
      order,
      destination: this.destinationOf(order),
    }));
    const sequence: Array<{ orderId: string; orderRef: string; distanceMeters: number | null }> = [];
    let cursor = origin;
    while (remaining.length > 0) {
      let bestIndex = 0;
      let bestDistance = Number.POSITIVE_INFINITY;
      remaining.forEach((candidate, index) => {
        const target = candidate.destination ?? origin;
        const distance = haversineMeters(cursor, target);
        if (distance < bestDistance) {
          bestDistance = distance;
          bestIndex = index;
        }
      });
      const [chosen] = remaining.splice(bestIndex, 1);
      sequence.push({
        orderId: chosen.order.id,
        orderRef: chosen.order.orderRef,
        distanceMeters: chosen.destination ? bestDistance : null,
      });
      if (chosen.destination) cursor = chosen.destination;
    }

    const zoneSlug = dto.deliveryZoneWard
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 24) || 'eneo';
    const dateSlug = dto.date.replace(/-/g, '');
    const existingCount = await this.prismaService.deliveryRouteBatch.count({
      where: {
        sellerBusinessId,
        zoneWard: dto.deliveryZoneWard,
        scheduledDate: scheduled,
      },
    });

    for (let attempt = 1; attempt <= 20; attempt += 1) {
      const batchCode = `RT-${zoneSlug}-${dateSlug}-${String(existingCount + attempt).padStart(2, '0')}`;
      try {
        const batch = await this.prismaService.$transaction(async (tx) => {
          const createdBatch = await tx.deliveryRouteBatch.create({
            data: {
              batchCode,
              sellerBusinessId,
              zoneWard: dto.deliveryZoneWard,
              scheduledDate: scheduled,
              assignedDriverId: dto.driverUserId ?? null,
              status: dto.driverUserId ? 'ASSIGNED' : 'DRAFT',
            },
          });

          for (const stop of sequence) {
            await tx.order.update({
              where: { id: stop.orderId },
              data: {
                routeBatchId: createdBatch.id,
                ...(dto.driverUserId ? { driverUserId: dto.driverUserId } : {}),
              },
            });
          }
          return createdBatch;
        });

        const map = await this.getRouteMap({ batchId: batch.id }, user, tenantContext);
        return {
          created: true,
          batchId: batch.id,
          batchCode: batch.batchCode,
          status: batch.status,
          zoneWard: batch.zoneWard,
          scheduledDate: dto.date,
          assignedDriverId: batch.assignedDriverId,
          stopCount: sequence.length,
          sequence,
          map,
        };
      } catch (error) {
        if (
          typeof error === 'object' &&
          error !== null &&
          'code' in error &&
          (error as { code?: string }).code === 'P2002'
        ) {
          continue;
        }
        throw error;
      }
    }
    throw new BadRequestException('Imeshindikana kuunda batch ya route; jaribu tena.');
  }

  async getRouteMap(
    query: { orderId?: string; batchId?: string },
    user: AuthenticatedUser,
    tenantContext?: TenantContext,
  ) {
    const sellerBusinessId = await this.resolveSellerBusinessId(user, tenantContext);
    const seller = await this.prismaService.businessProfile.findUnique({
      where: { id: sellerBusinessId },
      select: { id: true, businessName: true, latitude: true, longitude: true, wardName: true, routeWaypoints: true },
    });
    if (!seller) {
      throw new NotFoundException('Wasifu wa Merchant haukupatikana.');
    }

    const orders = await this.prismaService.order.findMany({
      where: {
        sellerBusinessId,
        ...(query.batchId
          ? { routeBatchId: query.batchId }
          : query.orderId
            ? { id: query.orderId }
            : { id: '__none__' }),
      } as any,
      include: {
        buyer: { select: { fullName: true, phoneE164: true } },
        savedLocation: true,
      },
      orderBy: { placedAt: 'asc' },
    });
    if (!query.batchId && !query.orderId) {
      throw new BadRequestException('Toa orderId au batchId kwa ramani ya route.');
    }
    if (query.batchId && orders.length === 0) {
      throw new NotFoundException(`Batch ${query.batchId} haikupatikana.`);
    }
    if (!query.batchId && orders.length === 0) {
      throw new NotFoundException(`Oda ${query.orderId} haikupatikana.`);
    }

    const origin = {
      label: seller.businessName,
      zoneWard: seller.wardName ?? null,
      latitude: Number(seller.latitude),
      longitude: Number(seller.longitude),
    };
    const mappedStops = orders.map((order) => {
      const destination = this.destinationOf(order);
      return {
        orderId: order.id,
        orderRef: order.orderRef,
        stopNumber: 0,
        buyerName: order.buyer?.fullName ?? null,
        buyerPhoneE164: order.buyer?.phoneE164 ?? null,
        destination,
        hasGpsPin: Boolean(destination),
        routePinPoints: destination?.routePinPoints ?? [],
        routeBatchId: order.routeBatchId,
      };
    });
    const stops = (
      query.batchId ? orderStopsNearestNeighbour(mappedStops, origin) : mappedStops
    ).map((stop, index) => ({ ...stop, stopNumber: index + 1 }));

    return {
      batchId: query.batchId ?? null,
      orderId: query.orderId ?? null,
      sellerBusinessId,
      origin,
      merchantRouteWaypoints: normalizePinPoints(seller.routeWaypoints),
      stops,
      routePolyline: [origin, ...stops.filter((stop) => stop.destination).map((stop) => stop.destination!)],
      totalStops: stops.length,
      gpsPinnedStops: stops.filter((stop) => stop.hasGpsPin).length,
    };
  }
}
