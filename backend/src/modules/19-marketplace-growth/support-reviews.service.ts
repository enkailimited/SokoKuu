import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { PrismaService } from '@database/prisma.service';
import { AuthenticatedUser } from '@common/security/auth.types';
import { Role } from '@common/security/roles.enum';
import { RealtimeGateway } from '@modules/13-notifications/realtime.gateway';
import { ReviewDto, TicketDto, TicketMessageDto, TicketStatusDto } from './growth.dto';

@Injectable()
export class SupportReviewsService {
  constructor(private readonly db: PrismaService, private readonly realtime: RealtimeGateway) {}

  async review(orderId: string, user: AuthenticatedUser, dto: ReviewDto) {
    return this.db.runInTransaction('ReadCommitted', async tx => {
      // Lock the order first, then the Merchant, so concurrent reviews cannot lose aggregate updates.
      await tx.$queryRaw`SELECT id FROM orders WHERE id=${orderId}::uuid FOR UPDATE`;
      const order = await tx.order.findUnique({ where: { id: orderId } });
      if (!order || order.buyerUserId !== user.sub) throw new NotFoundException('Order not found.');
      if (order.status !== 'DELIVERED') throw new BadRequestException('Only delivered orders can be rated.');
      if (dto.driverRating && !order.driverUserId) throw new BadRequestException('This order has no delivery driver.');
      const prior = await tx.merchantReview.findUnique({ where: { orderId } });
      if (prior) return prior;
      await tx.$queryRaw`SELECT id FROM business_profiles WHERE id=${order.sellerBusinessId}::uuid FOR UPDATE`;
      const review = await tx.merchantReview.create({ data: { orderId, reviewerUserId: user.sub,
        sellerBusinessId: order.sellerBusinessId, driverUserId: order.driverUserId,
        ...dto, quickTags: dto.quickTags ?? [], comment: dto.comment?.trim() } });
      const aggregate = await tx.merchantReview.aggregate({ where: { sellerBusinessId: order.sellerBusinessId }, _avg: { merchantRating: true }, _count: true });
      await tx.businessProfile.update({ where: { id: order.sellerBusinessId }, data: {
        averageRating: aggregate._avg.merchantRating ?? 5, totalReviewsCount: aggregate._count,
      } });
      return review;
    });
  }
  async reviews(businessId: string, page: number) {
    const [merchant, reviews, breakdown, tags] = await Promise.all([
      this.db.businessProfile.findUnique({ where: { id: businessId }, select: { businessName: true, averageRating: true, totalReviewsCount: true } }),
      this.db.merchantReview.findMany({ where: { sellerBusinessId: businessId }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip: (page-1)*20, take: 20,
        select: { id: true, merchantRating: true, driverRating: true, quickTags: true, comment: true, createdAt: true } }),
      this.db.merchantReview.groupBy({ by: ['merchantRating'], where: { sellerBusinessId: businessId }, _count: true }),
      this.db.$queryRaw`SELECT tag, COUNT(*)::int AS count FROM merchant_reviews, unnest(quick_tags) AS tag WHERE seller_business_id=${businessId}::uuid GROUP BY tag ORDER BY count DESC LIMIT 6`,
    ]);
    if (!merchant) throw new NotFoundException('Merchant not found.');
    return { merchant, reviews, breakdown, topTags: tags, page };
  }
  private notify(userId: string, ticketId: string) {
    const event = { eventType: 'SUPPORT_TICKET_UPDATED', ticketId };
    this.realtime.sendToUser(userId, event);
    this.realtime.sendToRole(Role.SUPER_ADMIN, event);
  }
  async recentOrders(user: AuthenticatedUser) {
    return this.db.order.findMany({ where: { OR: [{ buyerUserId: user.sub }, { driverUserId: user.sub }, { seller: { ownerUserId: user.sub } }] },
      select: { id: true, orderRef: true, status: true, driverUserId: true, buyerUserId: true, seller: { select: { businessName: true, logoCdnUrl: true } }, review: { select: { id: true } } },
      take: 50, orderBy: { placedAt: 'desc' } });
  }
  async createTicket(user: AuthenticatedUser, dto: TicketDto) {
    const ticket = await this.db.runInTransaction('ReadCommitted', async tx => {
      let priority = 'NORMAL';
      if (dto.orderId) {
        const order = await tx.order.findUnique({ where: { id: dto.orderId }, include: { seller: { select: { ownerUserId: true } } } });
        if (!order || ![order.buyerUserId, order.driverUserId, order.seller.ownerUserId].includes(user.sub)) throw new ForbiddenException('This order is not linked to your account.');
        if (['PLACED', 'DISPATCHED', 'DISPUTED'].includes(order.status)) priority = 'HIGH';
      }
      const merchant = await tx.businessProfile.findFirst({ where: { ownerUserId: user.sub }, select: { id: true } });
      return tx.supportTicket.create({ data: {
        ticketCode: `TKT-${new Date().toISOString().slice(0,10).replace(/-/g,'')}-${randomUUID().slice(0,8).toUpperCase()}`,
        userId: user.sub, businessProfileId: merchant?.id, orderId: dto.orderId,
        category: dto.category, subject: dto.subject.trim(), priority,
        messages: { create: { senderUserId: user.sub, senderRole: user.role, message: dto.message.trim(), attachmentUrl: dto.attachmentUrl } },
      } });
    });
    this.notify(user.sub, ticket.id);
    return ticket;
  }
  async tickets(user: AuthenticatedUser, admin: boolean, status?: string, priority?: string) {
    if (admin && user.role !== Role.SUPER_ADMIN) throw new ForbiddenException();
    return this.db.supportTicket.findMany({ where: { ...(admin ? {} : { userId: user.sub }), ...(status ? { status } : {}), ...(priority ? { priority } : {}) },
      orderBy: { updatedAt: 'desc' }, take: 200, include: { _count: { select: { messages: true } }, merchant: { select: { id: true, businessName: true } }, order: { select: { id: true, orderRef: true, status: true } } } });
  }
  async ticket(user: AuthenticatedUser, id: string) {
    const ticket = await this.db.supportTicket.findUnique({ where: { id }, include: {
      messages: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 500 },
      order: { select: { id: true, orderRef: true, status: true } }, merchant: { select: { id: true, businessName: true } },
    } });
    if (!ticket || (ticket.userId !== user.sub && user.role !== Role.SUPER_ADMIN)) throw new NotFoundException('Ticket not found.');
    return ticket;
  }
  async reply(user: AuthenticatedUser, id: string, dto: TicketMessageDto) {
    const ticket = await this.ticket(user, id);
    const result = await this.db.runInTransaction('ReadCommitted', async tx => {
      await tx.$queryRaw`SELECT id FROM support_tickets WHERE id=${id}::uuid FOR UPDATE`;
      const current = await tx.supportTicket.findUniqueOrThrow({ where: { id } });
      if (current.status === 'CLOSED') throw new BadRequestException('This ticket is closed. Open a new ticket for more help.');
      await tx.supportTicket.update({ where: { id }, data: { updatedAt: new Date(),
        ...(current.status === 'RESOLVED' ? { status: 'OPEN', resolvedAt: null, resolvedByAdminId: null } : {}) } });
      return tx.supportTicketMessage.create({ data: { ticketId: id, senderUserId: user.sub, senderRole: user.role, message: dto.message.trim(), attachmentUrl: dto.attachmentUrl } });
    });
    this.notify(ticket.userId, id);
    return result;
  }
  async updateTicket(user: AuthenticatedUser, id: string, dto: TicketStatusDto) {
    if (user.role !== Role.SUPER_ADMIN) throw new ForbiddenException();
    await this.ticket(user, id);
    const ticket = await this.db.runInTransaction('ReadCommitted', async tx => {
      await tx.$queryRaw`SELECT id FROM support_tickets WHERE id=${id}::uuid FOR UPDATE`;
      const result = await tx.supportTicket.update({ where: { id }, data: { ...dto,
        ...(dto.status ? { resolvedAt: ['RESOLVED','CLOSED'].includes(dto.status) ? new Date() : null,
          resolvedByAdminId: ['RESOLVED','CLOSED'].includes(dto.status) ? user.sub : null } : {}) } });
      await tx.securityAuditLog.create({ data: { userId: user.sub, eventType: 'SUPPORT_TICKET_STATUS_UPDATED', details: { ticketId: id, ...dto } } });
      return result;
    });
    this.notify(ticket.userId, id);
    return ticket;
  }
}
