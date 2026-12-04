import { Module } from '@nestjs/common';
import { EvpayWebhookGuard } from '@common/security/evpay-webhook.guard';
import { NotificationsModule } from '@modules/13-notifications/notifications.module';
import { EvpayClient } from './evpay.client';
import {
  AdminFinanceController,
  AdminMonetizationController,
  EvpayWebhookController,
  MerchantMonetizationController,
  MerchantWalletController,
  SupportReviewsController,
} from './growth.controller';
import { MonetizationService } from './monetization.service';
import { PlatformFinanceService } from './platform-finance.service';
import { SupportReviewsService } from './support-reviews.service';
import { MerchantWalletService } from './wallet.service';
import { EvpaySettlementWorker } from './evpay-settlement.worker';

@Module({
  imports: [NotificationsModule],
  controllers: [
    AdminFinanceController,
    AdminMonetizationController,
    MerchantMonetizationController,
    MerchantWalletController,
    EvpayWebhookController,
    SupportReviewsController,
  ],
  providers: [
    PlatformFinanceService,
    MonetizationService,
    EvpayClient,
    MerchantWalletService,
    SupportReviewsService,
    EvpayWebhookGuard,
    EvpaySettlementWorker,
  ],
})
export class GrowthModule {}
