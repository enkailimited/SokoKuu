import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { OrderChannel, OrderMode, OrderOrigin, OrderStatus, Prisma } from '@prisma/client';
import { createHash, randomBytes, randomUUID } from 'crypto';
import { AuthenticatedUser, TenantContext } from '@common/security/auth.types';
import { Role } from '@common/security/roles.enum';
import { OutboxService } from '@database/outbox.service';
import { PrismaService } from '@database/prisma.service';
import { PricingRoutingEngine } from '@modules/07-pricing/pricing-routing.engine';
import { autoAssignOrderToBatch } from '@modules/12-dispatch/auto-batch.service';
import { DispatchService } from '@modules/12-dispatch/dispatch.service';
import { RedisService } from '@redis/redis.service';
import {
  CancelOrderDto,
  CreateOrderRequestDto,
  OrderModeDto,
  SubmitBatchOrdersDto,
} from './dto/orders.dto';
import { assertValidOrderTransition } from './order-state.policy';

export interface OrderReceiptLineResponse {
  productId: string;
  unitType: string;
  quantity: number;
  baseUnitsTotal: number;
  unitPriceTzs: number;
  lineTotalTzs: number;
  isWholesaleTierApplied: boolean;
}

export interface OrderReceiptResponse {
  orderId: string;
  orderRef: string;
  buyerUserId: string;
  sellerBusinessId: string;
  status: OrderStatus;
  originChannel: OrderOrigin;
  orderChannel: OrderChannel;
  orderMode: OrderMode;
  scheduledDeliveryDate: string | null;
  routingOutputCode: 'ROUTED_PLATFORM_MANAGED_HELPDESK' | 'ROUTED_DIRECT_MERCHANT_DB';
  targetPipeline: string;
  expectedTotalTzs: number;
  deliveryFeeTzs: number;
  paymentMethod: string;
  items: OrderReceiptLineResponse[];
  idempotentReplay: boolean;
  placedAtEat: string;
}

interface LockedProductStockRow {
  id: string;
  seller_business_id: string;
  global_catalog_id: string | null;
  name_sw: string;
  base_quarter_quanta_stock: number;
  sealed_bulk_packages_stock: number;
  quanta_per_sealed_package: number;
}

interface LockedOrderCancelRow {
  id: string;
  order_ref: string;
  buyer_user_id: string;
  seller_business_id: string;
  driver_user_id: string | null;
  status: OrderStatus;
  expected_total_tzs: bigint;
}

function generateOrderRef8(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = randomBytes(8);
  let out = '';
  for (let i = 0; i < 8; i += 1) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    private readonly prismaService: PrismaService,
    private readonly outboxService: OutboxService,
    private readonly redisService: RedisService,
    private readonly pricingEngine: PricingRoutingEngine,
    private readonly dispatchService: DispatchService,
  ) {}

  async createOrder(
    dto: CreateOrderRequestDto,
    idempotencyKeyHeader: string | undefined,
    user: AuthenticatedUser,
    _tenantContext?: TenantContext,
  ): Promise<OrderReceiptResponse> {
    const idempotencyKey = idempotencyKeyHeader?.trim();
    if (!idempotencyKey || idempotencyKey.length < 4 || idempotencyKey.length > 120) {
      throw new BadRequestException(
        'X-Idempotency-Key header (4–120 characters) is required for order submission.',
      );
    }

    const { orderMode, scheduledDeliveryDate } = this.resolveAndValidateOrderMode(
      dto.orderMode,
      dto.scheduledDeliveryDate,
    );

    const scopeKey = `ORDER_CREATE:${user.sub}:${idempotencyKey}`;
    const orderChannel = dto.orderChannel ?? OrderChannel.RETAIL_MARKETPLACE;
    const canonicalPayload = JSON.stringify({
      sellerBusinessId: dto.sellerBusinessId,
      originChannel: dto.originChannel ?? 'PWA_ONLINE',
      orderChannel,
      orderMode,
      scheduledDeliveryDate,
      paymentMethod: dto.paymentMethod ?? 'CASH',
      deliveryFeeTzs: dto.deliveryFeeTzs ?? 0,
      items: dto.items.map((item) => ({
        productId: item.productId,
        unitType: item.unitType,
        quantity: item.quantity,
        supplierListingId: item.supplierListingId ?? null,
      })),
    });
    const requestHash = createHash('sha256').update(canonicalPayload).digest('hex');

    const lockKey = `idem:lock:${scopeKey}`;
    const lockToken = randomUUID();
    const lockAcquired = await this.tryAcquireRedisLock(lockKey, lockToken, 15);
    if (!lockAcquired) {
      throw new ConflictException(
        'Concurrent duplicate order submission in progress for this X-Idempotency-Key.',
      );
    }

    try {
      const receipt = await this.prismaService.runInTransaction('Serializable', async (tx) => {
        const now = new Date();
        const existingIdem = await tx.idempotencyKey.findUnique({
          where: { scopeKey },
        });

        if (existingIdem && existingIdem.expiresAt > now) {
          if (existingIdem.requestHash !== requestHash) {
            throw new ConflictException(
              'IDEMPOTENCY_KEY_PAYLOAD_MISMATCH: X-Idempotency-Key was already used with a different order payload.',
            );
          }
          if (existingIdem.responseBody) {
            const cached = existingIdem.responseBody as unknown as OrderReceiptResponse;
            return {
              ...cached,
              idempotentReplay: true,
            };
          }
        }

        const quote = await this.pricingEngine.calculateOrderQuote(
          {
            sellerBusinessId: dto.sellerBusinessId,
            deliveryFeeTzs: dto.deliveryFeeTzs,
            orderChannel,
            items: dto.items.map((item) => ({
              productId: item.productId,
              unitType: item.unitType,
              quantity: item.quantity,
              supplierListingId: item.supplierListingId,
            })),
          },
          tx,
        );

        const orderId = randomUUID();
        const orderRef = generateOrderRef8();
        const originChannel = dto.originChannel ?? 'PWA_ONLINE';

        // Aggregate required Quarter-Quanta per product in deterministic sorted UUID order (deadlock-free)
        const requiredByProduct = new Map<string, number>();
        for (const line of quote.lines) {
          requiredByProduct.set(
            line.productId,
            (requiredByProduct.get(line.productId) ?? 0) + line.totalQuarterQuanta,
          );
        }

        const sortedProductIds = Array.from(requiredByProduct.keys()).sort();
        for (const productId of sortedProductIds) {
          const totalNeededQuanta = requiredByProduct.get(productId) ?? 0;

          const lockedRows = await tx.$queryRaw<LockedProductStockRow[]>`
            SELECT id::text AS id,
                   seller_business_id::text AS seller_business_id,
                   global_catalog_id::text AS global_catalog_id,
                   name_sw,
                   base_quarter_quanta_stock,
                   sealed_bulk_packages_stock,
                   quanta_per_sealed_package
              FROM products
             WHERE id = ${productId}::uuid
               AND is_active = TRUE
               FOR UPDATE
          `;

          const locked = lockedRows[0];
          if (!locked) {
            throw new NotFoundException(`Product ${productId} was not found or is inactive.`);
          }

          let currentLoose = Number(locked.base_quarter_quanta_stock);
          const currentSealed = Number(locked.sealed_bulk_packages_stock);

          if (currentLoose < totalNeededQuanta) {
            try {
              await tx.$executeRaw`
                CALL auto_break_bulk_package(${productId}::uuid, ${totalNeededQuanta}::integer)
              `;
            } catch (error) {
              const message = error instanceof Error ? error.message : String(error);
              if (message.includes('INSUFFICIENT_SEALED_BULK') || message.includes('P0002')) {
                throw new ConflictException(
                  `Insufficient inventory for product ${productId}: loose=${currentLoose} quanta, sealed=${currentSealed} packages, needed=${totalNeededQuanta} quanta.`,
                );
              }
              throw error;
            }

            const refreshedRows = await tx.$queryRaw<Array<{ base_quarter_quanta_stock: number }>>`
              SELECT base_quarter_quanta_stock
                FROM products
               WHERE id = ${productId}::uuid
            `;
            currentLoose = Number(refreshedRows[0]?.base_quarter_quanta_stock ?? 0);
          }

          if (currentLoose < totalNeededQuanta) {
            throw new ConflictException(
              `Insufficient shelf inventory for product ${productId}: available=${currentLoose}, required=${totalNeededQuanta}.`,
            );
          }

          const remainingLoose = currentLoose - totalNeededQuanta;
          await tx.$executeRaw`
            UPDATE products
               SET base_quarter_quanta_stock = ${remainingLoose}::integer,
                   version = version + 1,
                   updated_at = NOW()
             WHERE id = ${productId}::uuid
          `;

          if (orderChannel === OrderChannel.SUPPLIER_TO_WHOLESALER) {
            if (!locked.global_catalog_id) {
              throw new UnprocessableEntityException(
                `Supplier product ${productId} is not linked to soko_global_catalog.`,
              );
            }
            await tx.supplierStockMovement.create({
              data: {
                supplierBusinessId: quote.sellerBusinessId,
                productId,
                globalCatalogId: locked.global_catalog_id,
                movementType: 'ORDER_RESERVED',
                quantityQuanta: -totalNeededQuanta,
                referenceType: 'ORDER_RESERVATION',
                referenceId: orderId,
                recordedByUserId: user.sub,
                note: `Reserved for supplier B2B order ${orderRef}`,
              },
            });
          }
        }

        const isManaged = quote.isPlatformManaged;
        const routingOutputCode = isManaged
          ? 'ROUTED_PLATFORM_MANAGED_HELPDESK'
          : 'ROUTED_DIRECT_MERCHANT_DB';
        const targetPipeline = isManaged
          ? 'SUPER_ADMIN_HELPDESK_PIPELINE'
          : 'WHOLESALER_VENDOR_TERMINAL';

        const paymentMethod = dto.paymentMethod ?? 'CASH';

        const sellerZone = await tx.businessProfile.findUnique({
          where: { id: quote.sellerBusinessId },
          select: { ward: true, wardName: true },
        });
        const deliveryZoneWard = (sellerZone as any)?.wardName || sellerZone?.ward || null;
        const rawDateStr =
          scheduledDeliveryDate ??
          (!dto.orderMode && dto.scheduledDeliveryDate ? dto.scheduledDeliveryDate.trim() : null);
        let scheduledDeliveryDateObj: Date | null = null;
        if (rawDateStr) {
          const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(rawDateStr);
          if (m) {
            scheduledDeliveryDateObj = new Date(
              Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])),
            );
          } else {
            const parsed = new Date(rawDateStr);
            if (!Number.isNaN(parsed.getTime())) {
              scheduledDeliveryDateObj = new Date(
                Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate()),
              );
            }
          }
        }

        const createdOrder = await tx.order.create({
          data: {
            id: orderId,
            orderRef,
            buyerUserId: user.sub,
            sellerBusinessId: quote.sellerBusinessId,
            status: 'PLACED',
            originChannel,
            orderChannel,
            orderMode,
            scheduledDeliveryDate: scheduledDeliveryDateObj,
            deliveryZoneWard,
            routingTargetPipeline: targetPipeline,
            rawSmsPayload: dto.rawSmsPayload ?? null,
            expectedTotalTzs: BigInt(quote.expectedTotalTzs),
            deliveryFeeTzs: BigInt(quote.deliveryFeeTzs),
            paymentMethod,
            paidAmountTzs: 0n,
          } as any,
          select: {
            id: true,
            orderRef: true,
            placedAt: true,
          },
        });

        await tx.orderItem.createMany({
          data: quote.lines.map((line) => ({
            orderId: createdOrder.id,
            productId: line.productId,
            unitType: line.unitType,
            quantity: line.quantity,
            baseUnitsTotal: line.totalQuarterQuanta,
            orderChannel,
            unitPriceTzs: BigInt(line.unitPriceTzs),
            lineTotalTzs: BigInt(line.lineTotalTzs),
            isWholesaleTierApplied: line.isWholesaleTierApplied,
          })),
        });

        await tx.orderDispatchAuditTrace.create({
          data: {
            orderId: createdOrder.id,
            orderRef8: createdOrder.orderRef,
            sellerBusinessId: quote.sellerBusinessId,
            isPlatformManagedSnapshot: isManaged,
            routingOutputCode,
            targetPipeline,
            txIsolationLevel: 'SERIALIZABLE',
            helpdeskStatus: isManaged ? 'OPEN' : 'DIRECT_MERCHANT',
          },
        });

        // If buyer is a Merchant, record lastAgreedPurchasePriceTzs on matching cloned SKUs
        // WITHOUT hydrating physical shelf inventory until GOODS_RECEIVED / DELIVERED.
        if (
          tx.businessProfile &&
          typeof tx.businessProfile.findFirst === 'function' &&
          tx.product &&
          typeof tx.product.findUnique === 'function' &&
          tx.merchantClonedProduct &&
          typeof tx.merchantClonedProduct.updateMany === 'function'
        ) {
          const buyerMerchant = await tx.businessProfile.findFirst({
            where: { ownerUserId: user.sub },
            select: { id: true },
          });
          if (buyerMerchant) {
            for (const line of quote.lines) {
              const prodMeta = await tx.product.findUnique({
                where: { id: line.productId },
                select: { globalCatalogId: true },
              });
              if (prodMeta?.globalCatalogId && line.totalQuarterQuanta > 0) {
                const agreedPerQuantum = BigInt(
                  Math.round(line.lineTotalTzs / line.totalQuarterQuanta),
                );
                await tx.merchantClonedProduct.updateMany({
                  where: {
                    retailerBusinessId: buyerMerchant.id,
                    globalCatalogId: prodMeta.globalCatalogId,
                  },
                  data: {
                    lastAgreedPurchasePriceTzs: agreedPerQuantum,
                  },
                });
              }
            }
          }
        }

        if (tx.financialAuditLog && typeof tx.financialAuditLog.create === 'function') {
          await tx.financialAuditLog.create({
            data: {
              actorUserId: user.sub,
              sellerBusinessId: quote.sellerBusinessId,
              orderId: createdOrder.id,
              eventType: 'ORDER_PLACED',
              amountTzs: BigInt(quote.expectedTotalTzs),
              previousState: null,
              newState: 'PLACED',
              details: {
                orderRef: createdOrder.orderRef,
                routingOutputCode,
                paymentMethod,
                totalQuarterQuanta: quote.totalQuarterQuanta,
              },
            },
          });
        }

        await this.outboxService.enqueue(
          {
            aggregateType: 'Order',
            aggregateId: createdOrder.id,
            eventType: isManaged ? 'ManagedOrderRoutedEvent' : 'DirectMerchantOrderPlacedEvent',
            routingKey: isManaged ? 'admin.managed.order_routed' : 'merchant.direct.order_placed',
            payload: {
              orderId: createdOrder.id,
              orderRef: createdOrder.orderRef,
              sellerBusinessId: quote.sellerBusinessId,
              sellerBusinessName: quote.sellerBusinessName,
              buyerUserId: user.sub,
              orderChannel,
              routingOutputCode,
              targetPipeline,
              expectedTotalTzs: quote.expectedTotalTzs,
              totalQuarterQuanta: quote.totalQuarterQuanta,
            },
          },
          tx,
        );

        const receipt: OrderReceiptResponse = {
          orderId: createdOrder.id,
          orderRef: createdOrder.orderRef,
          buyerUserId: user.sub,
          sellerBusinessId: quote.sellerBusinessId,
          status: 'PLACED',
          originChannel,
          orderChannel,
          orderMode,
          scheduledDeliveryDate,
          routingOutputCode,
          targetPipeline,
          expectedTotalTzs: quote.expectedTotalTzs,
          deliveryFeeTzs: quote.deliveryFeeTzs,
          paymentMethod,
          items: quote.lines.map((line) => ({
            productId: line.productId,
            unitType: line.unitType,
            quantity: line.quantity,
            baseUnitsTotal: line.totalQuarterQuanta,
            unitPriceTzs: line.unitPriceTzs,
            lineTotalTzs: line.lineTotalTzs,
            isWholesaleTierApplied: line.isWholesaleTierApplied,
          })),
          idempotentReplay: false,
          placedAtEat: createdOrder.placedAt.toISOString(),
        };

        const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
        await tx.idempotencyKey.upsert({
          where: { scopeKey },
          create: {
            scopeKey,
            requestHash,
            responseCode: 201,
            responseBody: receipt as unknown as Prisma.InputJsonValue,
            expiresAt,
          },
          update: {
            responseCode: 201,
            responseBody: receipt as unknown as Prisma.InputJsonValue,
            expiresAt,
          },
        });

        return receipt;
      });

      // Capacity-aware batching runs after commit so it can never roll back an
      // already-paid order. Failures are logged and retried on the next order.
      await this.autoAssignBestEffort(receipt.orderId);
      return receipt;
    } finally {
      await this.releaseRedisLock(lockKey, lockToken);
    }
  }

  private async autoAssignBestEffort(orderId: string) {
    try {
      await autoAssignOrderToBatch(this.prismaService, orderId);
    } catch (error) {
      this.logger.warn(
        `Auto-batch for order ${orderId} was skipped: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async submitBatchOrders(
    dto: SubmitBatchOrdersDto,
    idempotencyKeyHeader: string | undefined,
    user: AuthenticatedUser,
    tenantContext?: TenantContext,
  ) {
    const idempotencyKey = idempotencyKeyHeader?.trim();
    if (!idempotencyKey || idempotencyKey.length < 4 || idempotencyKey.length > 120) {
      throw new BadRequestException(
        'X-Idempotency-Key header (4–120 characters) is required for batch order submission.',
      );
    }

    const { orderMode, scheduledDeliveryDate } = this.resolveAndValidateOrderMode(
      dto.orderMode,
      dto.scheduledDeliveryDate,
    );

    const receipts: OrderReceiptResponse[] = [];
    const baseKey = idempotencyKey.slice(0, 80);

    for (let idx = 0; idx < dto.orders.length; idx += 1) {
      const entry = dto.orders[idx];
      const perMerchantKey = `${baseKey}:${idx}:${entry.sellerBusinessId.slice(0, 8)}`;
      const receipt = await this.createOrder(
        {
          sellerBusinessId: entry.sellerBusinessId,
          originChannel: dto.originChannel,
          orderChannel: entry.orderChannel,
          orderMode: orderMode === OrderMode.SCHEDULED ? OrderModeDto.SCHEDULED : OrderModeDto.INSTANT,
          scheduledDeliveryDate: scheduledDeliveryDate ?? undefined,
          paymentMethod: entry.paymentMethod ?? dto.paymentMethod ?? 'CASH',
          deliveryFeeTzs: entry.deliveryFeeTzs,
          items: entry.items,
        },
        perMerchantKey,
        user,
        tenantContext,
      );
      receipts.push(receipt);
    }

    return {
      batchCount: receipts.length,
      orderMode,
      scheduledDeliveryDate,
      totalBatchTzs: receipts.reduce((sum, r) => sum + r.expectedTotalTzs, 0),
      orders: receipts,
    };
  }

  private resolveAndValidateOrderMode(
    requestedMode?: OrderModeDto,
    rawScheduledDate?: string,
  ): { orderMode: OrderMode; scheduledDeliveryDate: string | null } {
    if (requestedMode !== OrderModeDto.SCHEDULED) {
      return { orderMode: OrderMode.INSTANT, scheduledDeliveryDate: null };
    }

    const trimmed = rawScheduledDate?.trim() ?? '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      throw new BadRequestException(
        'scheduledDeliveryDate (YYYY-MM-DD) is required when orderMode is SCHEDULED.',
      );
    }

    const parsed = new Date(`${trimmed}T00:00:00Z`);
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== trimmed) {
      throw new BadRequestException('scheduledDeliveryDate is not a valid calendar date.');
    }

    // Current date in East Africa Time (UTC+3)
    const nowEat = new Date(Date.now() + 3 * 60 * 60 * 1000);
    const todayEat = nowEat.toISOString().slice(0, 10);
    if (trimmed < todayEat) {
      throw new BadRequestException(
        `scheduledDeliveryDate (${trimmed}) cannot be in the past (today EAT: ${todayEat}).`,
      );
    }

    return {
      orderMode: OrderMode.SCHEDULED,
      scheduledDeliveryDate: trimmed,
    };
  }

  async cancelOrder(
    orderId: string,
    dto: CancelOrderDto,
    user: AuthenticatedUser,
    tenantContext?: TenantContext,
  ) {
    return this.prismaService.runInTransaction('Serializable', async (tx) => {
      const lockedOrders = await tx.$queryRaw<LockedOrderCancelRow[]>`
        SELECT id::text AS id,
               order_ref,
               buyer_user_id::text AS buyer_user_id,
               seller_business_id::text AS seller_business_id,
               driver_user_id::text AS driver_user_id,
               status,
               expected_total_tzs
          FROM orders
         WHERE id = ${orderId}::uuid
           FOR UPDATE
      `;

      const order = lockedOrders[0];
      if (!order) {
        throw new NotFoundException(`Order ${orderId} was not found.`);
      }

      const isAuthorized =
        user.role === Role.SUPER_ADMIN ||
        order.buyer_user_id === user.sub ||
        order.driver_user_id === user.sub ||
        (tenantContext?.businessId && order.seller_business_id === tenantContext.businessId);

      if (!isAuthorized) {
        throw new ForbiddenException('You are not authorized to cancel this order.');
      }

      assertValidOrderTransition(order.status, 'CANCELLED');

      const items = await tx.orderItem.findMany({
        where: { orderId },
        select: {
          productId: true,
          baseUnitsTotal: true,
        },
        orderBy: { productId: 'asc' },
      });

      // Aggregate and restore reserved Quarter-Quanta atomically in sorted order
      const restoreByProduct = new Map<string, number>();
      for (const item of items) {
        restoreByProduct.set(
          item.productId,
          (restoreByProduct.get(item.productId) ?? 0) + item.baseUnitsTotal,
        );
      }

      for (const [productId, restoreQuanta] of restoreByProduct.entries()) {
        await tx.$queryRaw`
          SELECT id FROM products WHERE id = ${productId}::uuid FOR UPDATE
        `;
        await tx.$executeRaw`
          UPDATE products
             SET base_quarter_quanta_stock = base_quarter_quanta_stock + ${restoreQuanta}::integer,
                 version = version + 1,
                 updated_at = NOW()
           WHERE id = ${productId}::uuid
        `;
      }

      const reason = dto.reason?.trim() || 'Cancelled by authorized participant';
      await tx.$executeRaw`
        UPDATE orders
           SET status = 'CANCELLED'::order_status,
               cancelled_at = NOW(),
               cancellation_reason = ${reason},
               version = version + 1
         WHERE id = ${orderId}::uuid
      `;

      await tx.$executeRaw`
        UPDATE cash_delivery_ledgers
           SET verification_status = 'DISPUTED'::ledger_verification_status,
               version = version + 1,
               updated_at = NOW()
         WHERE order_id = ${orderId}::uuid
      `;

      if (tx.financialAuditLog && typeof tx.financialAuditLog.create === 'function') {
        await tx.financialAuditLog.create({
          data: {
            actorUserId: user.sub,
            sellerBusinessId: order.seller_business_id,
            orderId: order.id,
            eventType: 'ORDER_CANCELLED_STOCK_RESTORED',
            amountTzs: BigInt(order.expected_total_tzs),
            previousState: order.status,
            newState: 'CANCELLED',
            details: {
              orderRef: order.order_ref,
              reason,
              restoredProducts: Array.from(restoreByProduct.entries()).map(([productId, quanta]) => ({
                productId,
                restoredQuanta: quanta,
              })),
            },
          },
        });
      }

      await this.outboxService.enqueue(
        {
          aggregateType: 'Order',
          aggregateId: order.id,
          eventType: 'OrderCancelledEvent',
          routingKey: 'orders.lifecycle.cancelled',
          payload: {
            orderId: order.id,
            orderRef: order.order_ref,
            sellerBusinessId: order.seller_business_id,
            previousStatus: order.status,
            reason,
          },
        },
        tx,
      );

      return {
        orderId: order.id,
        orderRef: order.order_ref,
        previousStatus: order.status,
        status: 'CANCELLED' as const,
        stockRestoredCount: restoreByProduct.size,
        reason,
        cancelledAtEat: new Date().toISOString(),
      };
    });
  }

  async getOrderDetails(
    orderId: string,
    user: AuthenticatedUser,
    tenantContext?: TenantContext,
  ) {
    const order = await this.prismaService.order.findUnique({
      where: { id: orderId },
      include: {
        items: true,
        cashLedger: {
          select: {
            id: true,
            verificationStatus: true,
            isBuyerConfirmed: true,
            isDriverConfirmed: true,
            isQrTokenConsumed: true,
            expectedCashAmount: true,
            collectedCashAmount: true,
            paymentMethod: true,
            reconciledAt: true,
          },
        },
      },
    });

    if (!order) {
      throw new NotFoundException(`Order ${orderId} was not found.`);
    }

    const isAuthorized =
      user.role === Role.SUPER_ADMIN ||
      order.buyerUserId === user.sub ||
      order.driverUserId === user.sub ||
      (tenantContext?.businessId && order.sellerBusinessId === tenantContext.businessId);

    if (!isAuthorized) {
      throw new ForbiddenException('Cross-tenant order inspection denied.');
    }

    return {
      orderId: order.id,
      orderRef: order.orderRef,
      buyerUserId: order.buyerUserId,
      sellerBusinessId: order.sellerBusinessId,
      driverUserId: order.driverUserId,
      status: order.status,
      originChannel: order.originChannel,
      orderMode: order.orderMode,
      scheduledDeliveryDate: order.scheduledDeliveryDate
        ? new Date(order.scheduledDeliveryDate).toISOString().slice(0, 10)
        : null,
      routingTargetPipeline: order.routingTargetPipeline,
      expectedTotalTzs: Number(order.expectedTotalTzs),
      deliveryFeeTzs: Number(order.deliveryFeeTzs),
      paymentMethod: order.paymentMethod,
      paidAmountTzs: Number(order.paidAmountTzs),
      placedAt: order.placedAt.toISOString(),
      dispatchedAt: order.dispatchedAt?.toISOString() ?? null,
      deliveredAt: order.deliveredAt?.toISOString() ?? null,
      cancelledAt: order.cancelledAt?.toISOString() ?? null,
      items: order.items.map((item) => ({
        id: item.id,
        productId: item.productId,
        unitType: item.unitType,
        quantity: item.quantity,
        baseUnitsTotal: item.baseUnitsTotal,
        unitPriceTzs: Number(item.unitPriceTzs),
        lineTotalTzs: Number(item.lineTotalTzs),
        isWholesaleTierApplied: item.isWholesaleTierApplied,
      })),
      cashLedger: order.cashLedger
        ? {
            id: order.cashLedger.id,
            verificationStatus: order.cashLedger.verificationStatus,
            isBuyerConfirmed: order.cashLedger.isBuyerConfirmed,
            isDriverConfirmed: order.cashLedger.isDriverConfirmed,
            isQrTokenConsumed: order.cashLedger.isQrTokenConsumed,
            expectedCashAmount: Number(order.cashLedger.expectedCashAmount),
            collectedCashAmount: Number(order.cashLedger.collectedCashAmount),
            paymentMethod: order.cashLedger.paymentMethod,
            reconciledAt: order.cashLedger.reconciledAt?.toISOString() ?? null,
          }
        : null,
    };
  }

  async listMyOrders(
    user: AuthenticatedUser,
    tenantContext?: TenantContext,
    scope: 'buying' | 'selling' | 'all' = 'all',
  ) {
    let where: Prisma.OrderWhereInput;

    if (scope === 'buying') {
      where = { buyerUserId: user.sub };
    } else if (scope === 'selling') {
      if (user.role === Role.SUPER_ADMIN) {
        where = {};
      } else if (tenantContext?.businessId) {
        where = { sellerBusinessId: tenantContext.businessId };
      } else {
        throw new ForbiddenException(
          'Authenticated Merchant tenant context is required for selling order queue.',
        );
      }
    } else if (user.role === Role.SUPER_ADMIN) {
      where = {};
    } else if (user.role === Role.DRIVER) {
      where = { driverUserId: user.sub };
    } else if (tenantContext?.businessId) {
      where = {
        OR: [
          { buyerUserId: user.sub },
          { sellerBusinessId: tenantContext.businessId },
        ],
      };
    } else {
      where = { buyerUserId: user.sub };
    }

    const orders = await this.prismaService.order.findMany({
      where,
      orderBy: { placedAt: 'desc' },
      take: 100,
      include: {
        seller: {
          select: {
            id: true,
            businessName: true,
            tier: true,
            smsShortCode: true,
            isPlatformManaged: true,
          },
        },
        buyer: {
          select: {
            id: true,
            fullName: true,
            phoneE164: true,
          },
        },
        items: {
          include: {
            product: {
              select: {
                id: true,
                smsItemCode: true,
                nameSw: true,
                nameEn: true,
              },
            },
          },
        },
        cashLedger: {
          select: {
            verificationStatus: true,
            isBuyerConfirmed: true,
            isDriverConfirmed: true,
            isQrTokenConsumed: true,
            expectedCashAmount: true,
            collectedCashAmount: true,
            paymentMethod: true,
            reconciledAt: true,
          },
        },
      },
    });

    return {
      count: orders.length,
      orders: orders.map((order) => ({
        orderId: order.id,
        orderRef: order.orderRef,
        buyerUserId: order.buyerUserId,
        buyerName: order.buyer.fullName,
        buyerPhoneE164: order.buyer.phoneE164,
        sellerBusinessId: order.sellerBusinessId,
        sellerBusinessName: order.seller.businessName,
        sellerTier: order.seller.tier,
        sellerShortCode: order.seller.smsShortCode,
        driverUserId: order.driverUserId,
        status: order.status,
        originChannel: order.originChannel,
        orderMode: order.orderMode,
        scheduledDeliveryDate: order.scheduledDeliveryDate
          ? new Date(order.scheduledDeliveryDate).toISOString().slice(0, 10)
          : null,
        routingTargetPipeline: order.routingTargetPipeline,
        expectedTotalTzs: Number(order.expectedTotalTzs),
        deliveryFeeTzs: Number(order.deliveryFeeTzs),
        paymentMethod: order.paymentMethod,
        paidAmountTzs: Number(order.paidAmountTzs),
        placedAt: order.placedAt.toISOString(),
        dispatchedAt: order.dispatchedAt?.toISOString() ?? null,
        deliveredAt: order.deliveredAt?.toISOString() ?? null,
        items: order.items.map((item) => ({
          id: item.id,
          productId: item.productId,
          smsItemCode: item.product.smsItemCode,
          nameSw: item.product.nameSw,
          nameEn: item.product.nameEn,
          unitType: item.unitType,
          quantity: item.quantity,
          baseUnitsTotal: item.baseUnitsTotal,
          unitPriceTzs: Number(item.unitPriceTzs),
          lineTotalTzs: Number(item.lineTotalTzs),
          isWholesaleTierApplied: item.isWholesaleTierApplied,
        })),
        cashLedger: order.cashLedger
          ? {
              verificationStatus: order.cashLedger.verificationStatus,
              isBuyerConfirmed: order.cashLedger.isBuyerConfirmed,
              isDriverConfirmed: order.cashLedger.isDriverConfirmed,
              isQrTokenConsumed: order.cashLedger.isQrTokenConsumed,
              expectedCashAmount: Number(order.cashLedger.expectedCashAmount),
              collectedCashAmount: Number(order.cashLedger.collectedCashAmount),
              paymentMethod: order.cashLedger.paymentMethod,
              reconciledAt: order.cashLedger.reconciledAt?.toISOString() ?? null,
            }
          : null,
      })),
    };
  }

  private async tryAcquireRedisLock(
    key: string,
    token: string,
    ttlSeconds: number,
  ): Promise<boolean> {
    try {
      const client = this.redisService.getClient() as unknown as {
        status?: string;
        set?: (...args: Array<string | number>) => Promise<string | null>;
      };
      if (!client || typeof client.set !== 'function') {
        return true;
      }
      if (client.status && client.status !== 'ready') {
        return true;
      }
      const res = await client.set(key, token, 'EX', ttlSeconds, 'NX');
      return res === 'OK';
    } catch {
      return true;
    }
  }

  private async releaseRedisLock(key: string, token: string): Promise<void> {
    try {
      const client = this.redisService.getClient() as unknown as {
        status?: string;
        eval?: (script: string, numkeys: number, ...args: string[]) => Promise<unknown>;
      };
      if (!client || typeof client.eval !== 'function') {
        return;
      }
      if (client.status && client.status !== 'ready') {
        return;
      }
      await client.eval(
        "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end",
        1,
        key,
        token,
      );
    } catch {
      // Lock naturally expires by TTL
    }
  }

  async getZoneSchedule(
    date: string,
    user: AuthenticatedUser,
    tenantContext?: TenantContext,
  ) {
    let sellerBusinessId = tenantContext?.businessId ?? null;
    if (user.role === Role.SUPER_ADMIN) {
      // super admin can pass? not specified; default to tenant context if present
      sellerBusinessId = tenantContext?.businessId ?? sellerBusinessId;
    } else {
      sellerBusinessId = tenantContext?.businessId ?? null;
    }
    if (!sellerBusinessId) {
      const owned = await this.prismaService.businessProfile.findFirst({
        where: { ownerUserId: user.sub },
        select: { id: true },
        orderBy: { createdAt: 'asc' },
      });
      sellerBusinessId = owned?.id ?? null;
    }
    if (!sellerBusinessId) {
      throw new ForbiddenException('Hakuna wasifu wa biashara uliopatikana kwa muuzaji huyu.');
    }

    const dayStart = new Date(`${date}T00:00:00.000Z`);
    const dayEnd = new Date(`${date}T23:59:59.999Z`);

    const orders = await this.prismaService.order.findMany({
      where: {
        sellerBusinessId,
        status: { in: ['PLACED', 'DISPATCHED'] as any },
        OR: [
          { scheduledDeliveryDate: { gte: dayStart, lte: dayEnd } as any },
          { scheduledDeliveryDate: null as any, placedAt: { gte: dayStart, lte: dayEnd } },
        ],
      } as any,
      include: {
        items: { select: { quantity: true, baseUnitsTotal: true } },
        buyer: { select: { fullName: true, phoneE164: true } },
        cashLedger: { select: { verificationStatus: true } },
      },
      orderBy: [{ deliveryZoneWard: 'asc' as any }, { placedAt: 'asc' }],
    });

    const groups = new Map<string, any>();
    for (const o of orders as any[]) {
      const zone = (o.deliveryZoneWard || 'Eneo Lisilojulikana').trim() || 'Eneo Lisilojulikana';
      if (!groups.has(zone)) {
        groups.set(zone, {
          deliveryZoneWard: zone,
          orderCount: 0,
          totalTzs: 0,
          totalPackages: 0,
          orders: [],
        });
      }
      const g = groups.get(zone);
      g.orderCount += 1;
      g.totalTzs += Number(o.expectedTotalTzs ?? 0n);
      const packages = (o.items || []).reduce(
        (sum: number, it: any) => sum + Number(it.quantity ?? 0),
        0,
      );
      g.totalPackages += packages;
      g.orders.push({
        orderId: o.id,
        orderRef: o.orderRef,
        status: o.status,
        expectedTotalTzs: Number(o.expectedTotalTzs ?? 0n),
        deliveryFeeTzs: Number(o.deliveryFeeTzs ?? 0n),
        scheduledDeliveryDate: o.scheduledDeliveryDate ? new Date(o.scheduledDeliveryDate).toISOString().slice(0, 10) : null,
        deliveryZoneWard: o.deliveryZoneWard ?? zone,
        buyerName: o.buyer?.fullName ?? null,
        buyerPhoneE164: o.buyer?.phoneE164 ?? null,
        verificationStatus: o.cashLedger?.verificationStatus ?? null,
        packages,
      });
    }

    const zones = Array.from(groups.values()).sort((a, b) => b.orderCount - a.orderCount || b.totalTzs - a.totalTzs);
    return {
      date,
      sellerBusinessId,
      zoneCount: zones.length,
      totalOrders: orders.length,
      zones,
    };
  }

  async dispatchZoneBatch(
    params: { date: string; deliveryZoneWard: string; driverUserId?: string },
    user: AuthenticatedUser,
    tenantContext?: TenantContext,
  ) {
    let sellerBusinessId = tenantContext?.businessId ?? null;
    if (!sellerBusinessId) {
      const owned = await this.prismaService.businessProfile.findFirst({
        where: { ownerUserId: user.sub },
        select: { id: true },
        orderBy: { createdAt: 'asc' },
      });
      sellerBusinessId = owned?.id ?? null;
    }
    if (!sellerBusinessId) {
      throw new ForbiddenException('Hakuna wasifu wa biashara uliopatikana kwa muuzaji huyu.');
    }

    const dayStart = new Date(`${params.date}T00:00:00.000Z`);
    const dayEnd = new Date(`${params.date}T23:59:59.999Z`);
    const zone = params.deliveryZoneWard.trim();

    const orders = await this.prismaService.order.findMany({
      where: {
        sellerBusinessId,
        status: 'PLACED' as any,
        deliveryZoneWard: zone as any,
        OR: [
          { scheduledDeliveryDate: { gte: dayStart, lte: dayEnd } as any },
          { scheduledDeliveryDate: null as any, placedAt: { gte: dayStart, lte: dayEnd } },
        ],
      } as any,
      select: { id: true, orderRef: true },
      orderBy: { placedAt: 'asc' },
    });

    if (orders.length === 0) {
      return {
        date: params.date,
        deliveryZoneWard: zone,
        dispatchedCount: 0,
        failed: [],
        message: 'Hakuna oda za PLACED zilizopatikana kwa eneo na tarehe hii.',
      };
    }

    const dispatched: Array<{ orderId: string; orderRef: string }> = [];
    const failed: Array<{ orderId: string; orderRef: string; reason: string }> = [];

    for (const o of orders) {
      try {
        await this.dispatchService.dispatchOrderAndAllocatePins(
          o.id,
          { driverUserId: params.driverUserId } as any,
          user,
          tenantContext,
        );
        dispatched.push({ orderId: o.id, orderRef: o.orderRef });
      } catch (err) {
        failed.push({
          orderId: o.id,
          orderRef: o.orderRef,
          reason: err instanceof Error ? err.message : 'Imeshindikana kutuma oda.',
        });
      }
    }

    return {
      date: params.date,
      deliveryZoneWard: zone,
      sellerBusinessId,
      dispatchedCount: dispatched.length,
      dispatched,
      failed,
    };
  }
}
