import { Module } from '@nestjs/common';
import { EvpayWebhookGuard } from '@common/security/evpay-webhook.guard';
import { NotificationsModule } from '@modules/13-notifications/notifications.module';
import {
  AdminMonetizationController,
  EvpayWebhookController,
  MerchantMonetizationController,
  MerchantWalletController,
  SupportReviewsController,
} from './growth.controller';
import { MonetizationService } from './monetization.service';
import { SupportReviewsService } from './support-reviews.service';
import { MerchantWalletService } from './wallet.service';

@Module({
  imports: [NotificationsModule],
  controllers: [
    AdminMonetizationController,
    MerchantMonetizationController,
    MerchantWalletController,
    EvpayWebhookController,
    SupportReviewsController,
  ],
  providers: [
    MonetizationService,
    MerchantWalletService,
    SupportReviewsService,
    EvpayWebhookGuard,
  ],
})
export class GrowthModule {}
