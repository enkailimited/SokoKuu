import {
  BadRequestException,
  Body,
  Controller,
  DefaultValuePipe,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import { AuthenticatedUser } from '@common/security/auth.types';
import {
  CurrentTenant,
  CurrentUser,
  Public,
  Roles,
  TenantScoped,
} from '@common/security/decorators';
import { EvpayWebhookGuard } from '@common/security/evpay-webhook.guard';
import { Role } from '@common/security/roles.enum';
import { AdminWalletCreditDto, BoostConfigDto, BoostRequestDto, EvpayWebhookDto, FeeConfigDto, ReviewDto, SponsorshipDto, SponsorshipPlanDto, TicketDto, TicketMessageDto, TicketStatusDto, WalletCheckoutDto } from './growth.dto';
import { IntegerJsonInterceptor } from './integer-json.interceptor';
import { MonetizationService } from './monetization.service';
import { PlatformFinanceService } from './platform-finance.service';
import { MerchantWalletService } from './wallet.service';
import { SupportReviewsService } from './support-reviews.service';

@Controller('api/v1/admin/monetization')
@UseInterceptors(IntegerJsonInterceptor)
@Roles(Role.SUPER_ADMIN)
export class AdminMonetizationController {
  constructor(private readonly service: MonetizationService) {}
  @Get('service-fees') fees() { return this.service.fees(); }
  @Patch('service-fees') updateFees(@Body() dto: FeeConfigDto, @CurrentUser('sub') id: string) { return this.service.updateFees(dto,id); }
  @Get('search-boost') boosts() { return this.service.boosts(); }
  @Patch('search-boost') updateBoosts(@Body() dto: BoostConfigDto, @CurrentUser('sub') id: string) { return this.service.updateBoosts(dto,id); }
  @Post('sponsorships') sponsorship(@Body() dto: SponsorshipDto, @CurrentUser('sub') id: string) { return this.service.sponsorship(dto,id); }
  @Get('sponsorship-plans') plans() { return this.service.sponsorshipPlans(); }
  @Post('sponsorship-plans') createPlan(@Body() dto: SponsorshipPlanDto, @CurrentUser('sub') id: string) { return this.service.saveSponsorshipPlan(dto,id); }
  @Patch('sponsorship-plans/:planId') updatePlan(
    @Param('planId', ParseUUIDPipe) planId: string,
    @Body() dto: SponsorshipPlanDto,
    @CurrentUser('sub') id: string,
  ) { return this.service.saveSponsorshipPlan({ ...dto, planId }, id); }
  @Post('merchants/:businessId/credit-wallet') creditWallet(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Body() dto: AdminWalletCreditDto,
    @CurrentUser('sub') id: string,
  ) { return this.service.creditWallet(businessId, dto, id); }
}

@Controller('api/v1/admin/finance')
@UseInterceptors(IntegerJsonInterceptor)
@Roles(Role.SUPER_ADMIN)
export class AdminFinanceController {
  constructor(private readonly service: PlatformFinanceService) {}

  @Get('overview')
  overview() {
    return this.service.overview();
  }

  @Get('income')
  income(
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number,
    @Query('limit', new DefaultValuePipe(20), ParseIntPipe) limit: number,
    @Query('source', new DefaultValuePipe('ALL')) source: string,
    @Query('status') status?: string,
  ) {
    return this.service.income({ page, limit, source, status });
  }

  @Get('wallet-transactions')
  @ApiOperation({ summary: 'List all Merchant wallet transactions for Super Admin audit' })
  walletTransactions(
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number,
    @Query('limit', new DefaultValuePipe(20), ParseIntPipe) limit: number,
    @Query('status') status?: string,
    @Query('businessId') businessId?: string,
  ) {
    return this.service.walletTransactions({ page, limit, status, businessId });
  }
}

@Controller('api/v1/merchant/monetization')
@UseInterceptors(IntegerJsonInterceptor)
@Roles(Role.SUPPLIER, Role.WHOLESALER, Role.RETAILER)
@TenantScoped()
export class MerchantMonetizationController {
  constructor(private readonly service: MonetizationService) {}
  @Get('summary') async summary(@CurrentUser('sub') userId: string, @CurrentTenant('businessId') id: string) { return this.service.summary(await this.service.merchantId(userId,id)); }
  @Post('request-boost') async request(@CurrentUser('sub') userId: string, @CurrentTenant('businessId') id: string, @Body() dto: BoostRequestDto) { return this.service.requestBoost(await this.service.merchantId(userId,id),dto); }
}

@Controller('api/v1/merchant/wallet')
@UseInterceptors(IntegerJsonInterceptor)
// Retail Dukas are exempt from service fees, but they may still buy a
// prepared Sponsored Boost plan from their dashboard.
@Roles(Role.SUPPLIER, Role.WHOLESALER, Role.RETAILER)
@TenantScoped()
export class MerchantWalletController {
  constructor(private readonly service: MerchantWalletService) {}

  @Get('summary')
  summary(
    @CurrentTenant('businessId') businessId: string,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number,
    @Query('limit', new DefaultValuePipe(20), ParseIntPipe) limit: number,
  ) {
    if (page < 1 || page > 10000 || limit < 1 || limit > 100) {
      throw new BadRequestException('Invalid pagination.');
    }
    return this.service.summary(businessId, page, limit);
  }

  @Post('evpay-checkout')
  checkout(
    @CurrentTenant('businessId') businessId: string,
    @Body() dto: WalletCheckoutDto,
  ) {
    return this.service.checkout(businessId, dto);
  }
}

@Controller('api/v1/webhooks')
export class EvpayWebhookController {
  constructor(private readonly service: MerchantWalletService) {}

  @Public()
  @UseGuards(EvpayWebhookGuard)
  @Post('evpay')
  @HttpCode(HttpStatus.OK)
  async handle(
    @Body() dto: EvpayWebhookDto,
    @Headers('x-evpay-delivery') deliveryId?: string,
  ) {
    await this.service.queueVerifiedWebhook(dto, deliveryId);
    // EvPay treats anything other than this exact acknowledgement as a failed
    // delivery and retries it.
    return { status: 'OK' };
  }
}

@Controller('api/v1')
export class SupportReviewsController {
  constructor(private readonly service: SupportReviewsService) {}
  @Post('orders/:orderId/review') review(@Param('orderId', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser, @Body() dto: ReviewDto) { return this.service.review(id,user,dto); }
  @Get('merchants/:businessId/reviews') reviews(@Param('businessId', ParseUUIDPipe) id: string, @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number) {
    if (page<1 || page>10000) throw new BadRequestException('Invalid page.');
    return this.service.reviews(id,page);
  }
  @Get('support/recent-orders') orders(@CurrentUser() user: AuthenticatedUser) { return this.service.recentOrders(user); }
  @Post('support/tickets') create(@CurrentUser() user: AuthenticatedUser, @Body() dto: TicketDto) { return this.service.createTicket(user,dto); }
  @Get('support/tickets/mine') mine(@CurrentUser() user: AuthenticatedUser) { return this.service.tickets(user,false); }
  @Get('support/tickets/:ticketId') ticket(@CurrentUser() user: AuthenticatedUser, @Param('ticketId', ParseUUIDPipe) id: string) { return this.service.ticket(user,id); }
  @Post('support/tickets/:ticketId/messages') reply(@CurrentUser() user: AuthenticatedUser, @Param('ticketId', ParseUUIDPipe) id: string, @Body() dto: TicketMessageDto) { return this.service.reply(user,id,dto); }
  @Roles(Role.SUPER_ADMIN) @Get('admin/support/tickets') queue(@CurrentUser() user: AuthenticatedUser, @Query('status') status?: string, @Query('priority') priority?: string) { return this.service.tickets(user,true,status,priority); }
  @Roles(Role.SUPER_ADMIN) @Patch('admin/support/tickets/:ticketId/status') update(@CurrentUser() user: AuthenticatedUser, @Param('ticketId', ParseUUIDPipe) id: string, @Body() dto: TicketStatusDto) { return this.service.updateTicket(user,id,dto); }
}
