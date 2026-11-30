import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuthenticatedUser, TenantContext } from '@common/security/auth.types';
import { PrismaService } from '@database/prisma.service';
import { DispatchService } from './dispatch.service';
import { DispatchRouteBatchDto } from './fleet.dto';
import { MerchantFleetService } from './merchant-fleet.service';

type Point = { latitude: number; longitude: number };

function haversineKm(a: Point, b: Point): number {
  const toRad = (value: number) => (value * Math.PI) / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLng = toRad(b.longitude - a.longitude);
  const lat1 = toRad(a.latitude);
  const lat2 = toRad(b.latitude);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

function orderCartons(order: { items: Array<{ unitType: string; quantity: number }> }): number {
  const eligible = order.items
    .filter((item) => ['CARTON', 'CRATE'].includes(item.unitType))
    .reduce((sum, item) => sum + item.quantity, 0);
  return eligible > 0 ? eligible : 1;
}

type RankedDriver = {
  rank: number;
  driverUserId: string;
  driverName: string;
  phoneE164: string;
  vehicleType: string;
  maxCartonCapacity: number;
  plateNumber: string | null;
  activeBatchCount: number;
  lastDispatchedAt: string | null;
  distanceKm: number | null;
  suitable: boolean;
};

type SplitAssignment = {
  driverUserId: string;
  driverName: string;
  vehicleType: string;
  maxCartonCapacity: number;
  assignedCartons: number;
  orderIds: string[];
};

@Injectable()
export class DriverQueueService {
  constructor(
    private readonly db: PrismaService,
    private readonly dispatchService: DispatchService,
    private readonly fleet: MerchantFleetService,
  ) {}

  async listBatches(
    user: AuthenticatedUser,
    tenant: TenantContext | undefined,
    status?: string,
    date?: string,
  ) {
    const businessProfileId = await this.fleet.merchantId(user, tenant);
    const scheduledDate = date ? this.parseDateOnly(date) : undefined;
    const batches = await this.db.deliveryRouteBatch.findMany({
      where: {
        sellerBusinessId: businessProfileId,
        ...(status ? { status } : {}),
        ...(scheduledDate ? { scheduledDate } : {}),
      },
      include: {
        deliveryZone: { select: { id: true, code: true, name: true } },
        assignedDriver: { select: { id: true, fullName: true, phoneE164: true } },
        _count: { select: { orders: true } },
      },
      orderBy: [{ queuePosition: 'asc' }, { scheduledDate: 'asc' }, { createdAt: 'asc' }],
      take: 200,
    });
    return {
      count: batches.length,
      batches: batches.map((batch) => ({
        ...batch,
        scheduledDate: batch.scheduledDate.toISOString().slice(0, 10),
        totalValueTzs: batch.totalValueTzs.toString(),
      })),
    };
  }

  /**
   * Deterministic queue ranking:
   * 1. suitable capacity first, then the SMALLEST suitable vehicle
   * 2. fewest active batches
   * 3. longest idle (oldest last dispatch; never-dispatched first)
   * 4. closest GPS to the batch origin
   * 5. driver id as a stable tie-breaker
   */
  async rankedDrivers(
    user: AuthenticatedUser,
    tenant: TenantContext | undefined,
    batchId?: string,
  ) {
    const businessProfileId = await this.fleet.merchantId(user, tenant);
    const batch = await this.findBatch(businessProfileId, batchId);
    const links = await this.db.merchantDriverLink.findMany({
      where: {
        businessProfileId,
        fleetStatus: 'ACTIVE',
        isDriverOnline: true,
        driver: { isActive: true },
      },
      include: {
        driver: { select: { id: true, fullName: true, phoneE164: true } },
      },
    });
    const driverIds = links.map((link) => link.driverUserId);
    const gpsAnchors = await this.db.userSavedLocation.findMany({
      where: { userId: { in: driverIds }, isDefault: true },
      select: { userId: true, latitude: true, longitude: true },
    });
    const gpsByDriver = new Map(gpsAnchors.map((row) => [row.userId, row]));
    const origin: Point = {
      latitude: Number(batch.seller.latitude),
      longitude: Number(batch.seller.longitude),
    };

    const ranked: RankedDriver[] = links
      .map((link) => {
        const anchor = gpsByDriver.get(link.driverUserId);
        return {
          rank: 0,
          driverUserId: link.driverUserId,
          driverName: link.driver.fullName,
          phoneE164: link.driver.phoneE164,
          vehicleType: link.vehicleType,
          maxCartonCapacity: link.maxCartonCapacity,
          plateNumber: link.plateNumber,
          activeBatchCount: link.activeBatchCount,
          lastDispatchedAt: link.lastDispatchedAt?.toISOString() ?? null,
          distanceKm: anchor ? haversineKm(origin, anchor) : null,
          suitable: link.maxCartonCapacity >= batch.totalCartonsCount,
        };
      })
      .sort((a, b) => {
        if (a.suitable !== b.suitable) return a.suitable ? -1 : 1;
        if (a.maxCartonCapacity !== b.maxCartonCapacity) {
          return a.maxCartonCapacity - b.maxCartonCapacity;
        }
        if (a.activeBatchCount !== b.activeBatchCount) {
          return a.activeBatchCount - b.activeBatchCount;
        }
        const aIdle = a.lastDispatchedAt ? Date.parse(a.lastDispatchedAt) : Number.NEGATIVE_INFINITY;
        const bIdle = b.lastDispatchedAt ? Date.parse(b.lastDispatchedAt) : Number.NEGATIVE_INFINITY;
        if (aIdle !== bIdle) return aIdle - bIdle;
        const aDistance = a.distanceKm ?? Number.POSITIVE_INFINITY;
        const bDistance = b.distanceKm ?? Number.POSITIVE_INFINITY;
        if (aDistance !== bDistance) return aDistance - bDistance;
        return a.driverUserId.localeCompare(b.driverUserId);
      })
      .map((driver, index) => ({ ...driver, rank: index + 1 }));

    const orders = await this.db.order.findMany({
      where: { routeBatchId: batch.id, status: 'PLACED' },
      select: { id: true, items: { select: { unitType: true, quantity: true } } },
      orderBy: { placedAt: 'asc' },
    });
    // Best-fit split: try the smallest vehicles first so a big vehicle is only
    // used when no smaller one can still carry the remaining cartons.
    const splitCandidates = [...ranked].sort(
      (a, b) => a.maxCartonCapacity - b.maxCartonCapacity || a.rank - b.rank,
    );
    const suggestedSplit = this.buildSplitPlan(
      splitCandidates,
      orders.map((order) => ({ orderId: order.id, cartons: orderCartons(order) })),
    );

    return {
      batchId: batch.id,
      batchCode: batch.batchCode,
      requiredCartons: batch.totalCartonsCount,
      queuePosition: batch.queuePosition,
      eligibleDriverCount: ranked.filter((driver) => driver.suitable).length,
      ranked,
      suggestedSplit,
    };
  }

  /**
   * Auto-dispatch uses the ranked queue; a Merchant may override it with one or
   * more driver IDs. Each order is dispatched through the legacy PIN-allocating
   * service in its own transaction (no nested interactive transactions).
   */
  async dispatchBatch(
    user: AuthenticatedUser,
    tenant: TenantContext | undefined,
    batchId: string,
    dto: DispatchRouteBatchDto,
  ) {
    const businessProfileId = await this.fleet.merchantId(user, tenant);
    const batch = await this.findBatch(businessProfileId, batchId);
    if (['COMPLETED', 'IN_TRANSIT'].includes(batch.status)) {
      throw new ConflictException('This batch has already been dispatched.');
    }
    const orders = await this.db.order.findMany({
      where: { routeBatchId: batchId, status: 'PLACED' },
      select: { id: true, items: { select: { unitType: true, quantity: true } } },
      orderBy: { placedAt: 'asc' },
    });
    if (orders.length === 0) {
      throw new ConflictException('No PLACED orders remain in this batch.');
    }

    let plan: SplitAssignment[];
    const requested = dto.driverUserIds?.length
      ? dto.driverUserIds
      : dto.driverUserId
        ? [dto.driverUserId]
        : [];

    if (requested.length > 0) {
      const links = await this.db.merchantDriverLink.findMany({
        where: {
          businessProfileId,
          driverUserId: { in: requested },
          fleetStatus: 'ACTIVE',
        },
        select: {
          driverUserId: true,
          vehicleType: true,
          maxCartonCapacity: true,
          driver: { select: { fullName: true } },
        },
      });
      const byDriver = new Map(links.map((link) => [link.driverUserId, link]));
      const missing = requested.filter((id) => !byDriver.has(id));
      if (missing.length) {
        throw new ConflictException(
          'Manual override drivers must be ACTIVE in this Merchant fleet.',
        );
      }
      plan = this.buildSplitPlan(
        requested.map((driverUserId) => {
          const link = byDriver.get(driverUserId)!;
          return {
            rank: 0,
            driverUserId,
            driverName: link.driver.fullName,
            phoneE164: '',
            vehicleType: link.vehicleType,
            maxCartonCapacity: link.maxCartonCapacity,
            plateNumber: null,
            activeBatchCount: 0,
            lastDispatchedAt: null,
            distanceKm: null,
            suitable: true,
          };
        }),
        orders.map((order) => ({ orderId: order.id, cartons: orderCartons(order) })),
      );
    } else {
      const queue = await this.rankedDrivers(user, tenant, batchId);
      plan = queue.suggestedSplit;
    }
    if (plan.length === 0) {
      throw new ConflictException('No online driver has capacity for this batch.');
    }
    const assignedOrderCount = plan.reduce((sum, row) => sum + row.orderIds.length, 0);
    if (assignedOrderCount !== orders.length) {
      throw new ConflictException(
        `Selected driver capacity covers only ${assignedOrderCount} of ${orders.length} orders. Add more drivers or choose larger vehicles.`,
      );
    }

    const dispatchedOrders: Array<{ orderId: string; driverUserId: string; pins: unknown }> = [];
    for (const assignment of plan) {
      for (const orderId of assignment.orderIds) {
        const dispatched = await this.dispatchService.dispatchOrderAndAllocatePins(
          orderId,
          { driverUserId: assignment.driverUserId },
          user,
          tenant,
        );
        dispatchedOrders.push({
          orderId,
          driverUserId: assignment.driverUserId,
          pins: {
            buyerConfirmationPin: dispatched.buyerConfirmationPin,
            driverConfirmationPin: dispatched.driverConfirmationPin,
          },
        });
      }
    }

    const primaryDriverId = plan[0]?.driverUserId ?? null;
    const updated = await this.db.$transaction(async (tx) => {
      for (const assignment of plan) {
        await tx.merchantDriverLink.updateMany({
          where: { businessProfileId, driverUserId: assignment.driverUserId },
          data: { activeBatchCount: { increment: 1 }, lastDispatchedAt: new Date() },
        });
      }
      const batchRow = await tx.deliveryRouteBatch.update({
        where: { id: batchId },
        data: {
          status: 'ASSIGNED',
          assignedDriverId: primaryDriverId,
          assignedDriverIds: plan.map((row) => row.driverUserId),
        },
      });
      await tx.securityAuditLog.create({
        data: {
          userId: user.sub,
          eventType: 'DELIVERY_BATCH_DISPATCHED',
          details: {
            batchId,
            batchCode: batchRow.batchCode,
            assignments: plan.map((row) => ({
              driverUserId: row.driverUserId,
              orderCount: row.orderIds.length,
              assignedCartons: row.assignedCartons,
            })),
          } as Prisma.InputJsonValue,
        },
      });
      return batchRow;
    });

    return {
      batchId,
      batchCode: updated.batchCode,
      status: updated.status,
      assignments: plan.map((row) => ({
        driverUserId: row.driverUserId,
        orderIds: row.orderIds,
        assignedCartons: row.assignedCartons,
      })),
      dispatchedOrders,
    };
  }

  /** Greedy first-fit split: smallest suitable vehicle consumes the next orders. */
  private buildSplitPlan(
    ranked: RankedDriver[],
    orderLoads: Array<{ orderId: string; cartons: number }>,
  ): SplitAssignment[] {
    const plan: SplitAssignment[] = [];
    const totalCartons = orderLoads.reduce((sum, row) => sum + row.cartons, 0);
    for (const driver of ranked) {
      if (plan.reduce((sum, row) => sum + row.assignedCartons, 0) >= totalCartons) break;
      plan.push({
        driverUserId: driver.driverUserId,
        driverName: driver.driverName,
        vehicleType: driver.vehicleType,
        maxCartonCapacity: driver.maxCartonCapacity,
        assignedCartons: 0,
        orderIds: [],
      });
    }
    for (const load of orderLoads) {
      const slot = plan.find((row) => row.assignedCartons + load.cartons <= row.maxCartonCapacity);
      if (!slot) break;
      slot.assignedCartons += load.cartons;
      slot.orderIds.push(load.orderId);
    }
    return plan.filter((row) => row.orderIds.length > 0);
  }

  private async findBatch(businessProfileId: string, batchId?: string) {
    const batch = batchId
      ? await this.db.deliveryRouteBatch.findFirst({
          where: { id: batchId, sellerBusinessId: businessProfileId },
          include: { seller: { select: { latitude: true, longitude: true } } },
        })
      : await this.db.deliveryRouteBatch.findFirst({
          where: {
            sellerBusinessId: businessProfileId,
            status: { in: ['FORMING', 'QUEUED', 'DRAFT'] },
          },
          include: { seller: { select: { latitude: true, longitude: true } } },
          orderBy: { queuePosition: 'asc' },
        });
    if (!batch) throw new NotFoundException('No active delivery batch found for this merchant.');
    return batch;
  }

  private parseDateOnly(value: string): Date {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      throw new ConflictException('date must be YYYY-MM-DD.');
    }
    return new Date(`${value}T00:00:00.000Z`);
  }
}
