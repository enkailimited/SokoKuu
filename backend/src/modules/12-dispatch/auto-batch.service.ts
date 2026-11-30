import { Prisma } from '@prisma/client';
import { PrismaService } from '@database/prisma.service';
import { resolveDeliveryZone } from '@modules/16-platform-admin/zone-resolution';

const ELIGIBLE_BATCH_UNITS = ['CARTON', 'CRATE'];

function haversineKm(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number },
): number {
  const toRad = (value: number) => (value * Math.PI) / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLng = toRad(b.longitude - a.longitude);
  const lat1 = toRad(a.latitude);
  const lat2 = toRad(b.latitude);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

function scheduledDateOf(order: { scheduledDeliveryDate: Date | null }): Date {
  if (order.scheduledDeliveryDate) return order.scheduledDeliveryDate;
  const eat = new Date(Date.now() + 3 * 60 * 60 * 1000);
  return new Date(Date.UTC(eat.getUTCFullYear(), eat.getUTCMonth(), eat.getUTCDate()));
}

/**
 * Capacity-aware (seller, zone, date) batching hook. Called after an order is
 * committed. Best-effort by design: a batching failure never rolls back payment
 * or order placement.
 */
export async function autoAssignOrderToBatch(db: PrismaService, orderId: string) {
  return db.$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: { id: orderId },
      include: {
        items: true,
        savedLocation: true,
        seller: { select: { latitude: true, longitude: true, ward: true, wardName: true } },
      },
    });
    if (!order || order.routeBatchId) return null;

    const seller = await tx.businessProfile.findUniqueOrThrow({
      where: { id: order.sellerBusinessId },
      select: {
        defaultUnassignedBatchMaxCartons: true,
        driverLinks: { where: { fleetStatus: 'ACTIVE' }, select: { maxCartonCapacity: true } },
      },
    });
    const maxCapacity = Math.max(
      seller.defaultUnassignedBatchMaxCartons,
      ...seller.driverLinks.map((link) => link.maxCartonCapacity),
    );
    const eligibleCartons = order.items
      .filter((item) => ELIGIBLE_BATCH_UNITS.includes(item.unitType))
      .reduce((sum, item) => sum + item.quantity, 0);
    // A single oversized order still becomes its own vehicle-sized batch.
    const orderCartons = eligibleCartons > 0 ? eligibleCartons : 1;

    let zoneId = order.deliveryZoneId ?? order.savedLocation?.deliveryZoneId ?? null;
    const zoneWardSource =
      order.deliveryZoneWard ?? order.savedLocation?.zoneWard ?? order.seller.wardName ?? order.seller.ward;
    if (!zoneId) {
      const resolved = await resolveDeliveryZone(tx, {
        latitude: order.savedLocation?.latitude ?? Number(order.seller.latitude),
        longitude: order.savedLocation?.longitude ?? Number(order.seller.longitude),
        ward: zoneWardSource,
      });
      zoneId = resolved?.id ?? null;
    }
    const zone = zoneId ? await tx.deliveryZone.findUnique({ where: { id: zoneId } }) : null;
    const zoneWard = zone?.name ?? zoneWardSource ?? 'Eneo lisilotajwa';
    const scheduledDate = scheduledDateOf(order);

    const openWhere: Prisma.DeliveryRouteBatchWhereInput = {
      sellerBusinessId: order.sellerBusinessId,
      scheduledDate,
      status: { in: ['FORMING', 'QUEUED', 'DRAFT'] },
      maxCartonLimit: { gte: orderCartons },
      OR: [
        ...(zoneId ? [{ deliveryZoneId: zoneId }] : []),
        { deliveryZoneId: null, zoneWard },
      ],
    };
    const candidates = await tx.deliveryRouteBatch.findMany({
      where: openWhere,
      orderBy: { queuePosition: 'desc' },
    });
    let batch = candidates.find(
      (candidate) => candidate.totalCartonsCount + orderCartons <= candidate.maxCartonLimit,
    );

    if (!batch) {
      const zoneCode = (zone?.code ?? 'ZONE_ENEO').replace(/^ZONE_/, '');
      const prefix = `BATCH-${zoneCode}-${scheduledDate.toISOString().slice(0, 10).replace(/-/g, '')}`;
      const existing = await tx.deliveryRouteBatch.count({ where: { batchCode: { startsWith: prefix } } });
      for (let attempt = existing + 1; attempt < existing + 50; attempt += 1) {
        const batchCode = `${prefix}-${String(attempt).padStart(2, '0')}`;
        try {
          batch = await tx.deliveryRouteBatch.create({
            data: {
              batchCode,
              sellerBusinessId: order.sellerBusinessId,
              zoneWard,
              scheduledDate,
              deliveryZoneId: zoneId,
              status: 'FORMING',
              autoCreated: true,
              maxCartonLimit: Math.max(maxCapacity, orderCartons),
              queuePosition: 1,
            },
          });
          break;
        } catch (error) {
          if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') {
            throw error;
          }
        }
      }
    }
    if (!batch) return null;

    await tx.order.update({
      where: { id: order.id },
      data: { routeBatchId: batch.id, deliveryZoneId: zoneId },
    });

    const batchOrders = await tx.order.findMany({
      where: { routeBatchId: batch.id },
      include: {
        items: true,
        savedLocation: { select: { latitude: true, longitude: true } },
      },
      orderBy: { placedAt: 'asc' },
    });
    const totalCartonsCount = batchOrders.reduce(
      (sum, row) =>
        sum +
        (row.items
          .filter((item) => ELIGIBLE_BATCH_UNITS.includes(item.unitType))
          .reduce((inner, item) => inner + item.quantity, 0) || 1),
      0,
    );
    const totalValueTzs = batchOrders.reduce((sum, row) => sum + row.expectedTotalTzs, 0n);
    const stops = batchOrders.map((row) => ({
      orderId: row.id,
      destination: row.savedLocation
        ? { latitude: row.savedLocation.latitude, longitude: row.savedLocation.longitude }
        : null,
    }));
    const origin = {
      latitude: Number(order.seller.latitude),
      longitude: Number(order.seller.longitude),
    };
    const remaining = [...stops];
    const routeSequence: string[] = [];
    let cursor = origin;
    while (remaining.length > 0) {
      let bestIndex = 0;
      let bestDistance = Number.POSITIVE_INFINITY;
      remaining.forEach((stop, index) => {
        if (!stop.destination) return;
        const distance = haversineKm(cursor, stop.destination!);
        if (distance < bestDistance) {
          bestDistance = distance;
          bestIndex = index;
        }
      });
      const [chosen] = remaining.splice(bestIndex, 1);
      routeSequence.push(chosen.orderId);
      if (chosen.destination) cursor = chosen.destination;
    }

    const updated = await tx.deliveryRouteBatch.update({
      where: { id: batch.id },
      data: {
        deliveryZoneId: zoneId,
        totalOrdersCount: batchOrders.length,
        totalCartonsCount,
        totalValueTzs,
        routeSequence: routeSequence as unknown as Prisma.InputJsonValue,
      },
    });
    return { batchId: updated.id, batchCode: updated.batchCode, totalCartonsCount };
  });
}
