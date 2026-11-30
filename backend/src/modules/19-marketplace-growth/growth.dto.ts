import { Allow, ArrayMaxSize, ArrayNotEmpty, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';

export class FeeConfigDto {
  @IsOptional() @IsBoolean() isEnabled?: boolean;
  @IsOptional() @IsBoolean() isSellerFeeEnabled?: boolean;
  @IsOptional() @IsBoolean() isBuyerFeeEnabled?: boolean;
  @IsOptional() @Matches(/^\d{1,12}$/) feePerUnitTzs?: string;
  @IsOptional() @Matches(/^\d{1,12}$/) sellerFeePerUnitTzs?: string;
  @IsOptional() @Matches(/^\d{1,12}$/) buyerFeePerUnitTzs?: string;
  @IsOptional() @Matches(/^\d{1,15}$/) minPaymentThresholdTzs?: string;
  @IsOptional() @IsBoolean() passThroughGatewayFee?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(9999) gatewayFeeBps?: number;
  @IsOptional() @IsArray() @ArrayNotEmpty() @ArrayUnique() @IsIn(['SUPPLIER', 'WHOLESALER'], { each: true }) applicableRoles?: string[];
  @IsOptional() @IsArray() @ArrayNotEmpty() @ArrayUnique() @IsIn(['SUPPLIER', 'WHOLESALER'], { each: true }) sellerTargetRoles?: string[];
  @IsOptional() @IsArray() @ArrayNotEmpty() @ArrayUnique() @IsIn(['SUPPLIER', 'WHOLESALER'], { each: true }) buyerTargetRoles?: string[];
  @IsOptional() @IsArray() @ArrayNotEmpty() @ArrayUnique() @ArrayMaxSize(20) @Matches(/^[A-Z][A-Z0-9_]{0,31}$/, { each: true }) eligibleUnitCodes?: string[];
}
export class BoostConfigDto {
  @IsOptional() @IsBoolean() isSponsoredBoostEnabled?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(1000) organicVelocityWeight?: number;
  @IsOptional() @IsInt() @Min(0) @Max(1000) proximityWeight?: number;
  @IsOptional() @IsInt() @Min(0) @Max(1000) sponsoredBoostWeight?: number;
  @IsOptional() @Matches(/^\d{1,12}$/) dailySponsorshipPriceTzs?: string;
  @IsOptional() @Matches(/^\d{1,12}$/) weeklySponsorshipPriceTzs?: string;
  @IsOptional() @IsInt() @Min(1) @Max(100) dailyBoostMultiplier?: number;
  @IsOptional() @IsInt() @Min(1) @Max(100) weeklyBoostMultiplier?: number;
}
export class BoostRequestDto {
  @IsIn(['DAILY_BOOST', 'WEEKLY_BOOST']) tierCode!: string;
}
export class SponsorshipPlanDto {
  @IsOptional() @IsUUID() planId?: string;
  @Matches(/^[a-zA-Z][A-Za-z0-9_]{1,31}$/) code!: string;
  @IsString() @Matches(/\S/) @MaxLength(120) name!: string;
  @IsOptional() @IsString() @MaxLength(240) description?: string;
  @IsInt() @Min(1) @Max(365) durationDays!: number;
  @Matches(/^\d{1,12}$/) priceTzs!: string;
  @IsInt() @Min(1) @Max(100) boostMultiplier!: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(9999) sortOrder?: number;
}
export class SponsorshipDto {
  @IsOptional() @IsUUID() sponsorshipId?: string;
  @IsUUID() businessProfileId!: string;
  @IsIn(['DAILY_BOOST', 'WEEKLY_BOOST', 'CUSTOM']) tierCode!: string;
  @IsIn(['ACTIVE', 'EXPIRED', 'CANCELLED']) status!: string;
  @IsInt() @Min(1) @Max(100) boostMultiplier!: number;
  @Matches(/^\d{1,12}$/) amountPaidTzs!: string;
  @IsISO8601() startsAt!: string;
  @IsISO8601() expiresAt!: string;
}
export class ReviewDto {
  @IsInt() @Min(1) @Max(5) merchantRating!: number;
  @IsOptional() @IsInt() @Min(1) @Max(5) driverRating?: number;
  @IsOptional() @IsArray() @ArrayUnique() @ArrayMaxSize(6) @IsIn(['COMPLETE', 'FAST', 'VALUE', 'COMMUNICATION', 'LATE', 'MISSING'], { each: true }) quickTags?: string[];
  @IsOptional() @IsString() @MaxLength(500) comment?: string;
}
export class TicketMessageDto {
  @IsString() @Matches(/\S/) @MaxLength(4000) message!: string;
  @IsOptional() @Matches(/^https:\/\/[^\s]+$/) @MaxLength(2048) attachmentUrl?: string;
}
export class TicketDto extends TicketMessageDto {
  @IsOptional() @IsUUID() orderId?: string;
  @IsIn(['ORDER_DELAY', 'PAYMENT_ISSUE', 'DAMAGED_GOODS', 'ACCOUNT_PIN', 'OTHER']) category!: string;
  @IsString() @Matches(/\S/) @MaxLength(160) subject!: string;
}
export class TicketStatusDto {
  @IsOptional() @IsIn(['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED']) status?: string;
  @IsOptional() @IsIn(['LOW', 'NORMAL', 'HIGH', 'URGENT']) priority?: string;
}

export class WalletCheckoutDto {
  @IsIn(['WALLET_TOPUP', 'PAY_SINGLE_ORDER_FEE', 'SETTLE_UNBILLED_FEES', 'SETTLE_WEEKLY_FEES', 'DAILY_BOOST', 'WEEKLY_BOOST'])
  purpose!: string;
  @Matches(/^\d{1,15}$/) baseAmountTzs!: string;
  @IsIn(['MPESA', 'MIXX', 'AIRTEL', 'HALOPESA']) mnoNetwork!: string;
  @Matches(/^\+255[67]\d{8}$/) payerPhoneE164!: string;
  @IsOptional() @IsUUID() orderId?: string;
  @IsOptional() @IsIn(['SELLER', 'BUYER']) partySide?: string;
  @IsOptional() @Matches(/^\d{4}-W\d{2}$/) billingWeekKey?: string;
  @IsOptional() @IsUUID() planId?: string;
}

export class EvpayWebhookDto {
  @IsOptional() @IsString() @MaxLength(80) txRef?: string;
  @IsOptional() @IsString() @MaxLength(128) externalProviderRef?: string;
  @IsIn(['COMPLETED', 'FAILED']) status!: string;
  @IsOptional() @Matches(/^\d{1,15}$/) amountTzs?: string;
  @IsOptional() @IsString() @MaxLength(128) providerRef?: string;
  @IsOptional() @IsString() @MaxLength(128) eventId?: string;
  @IsOptional() @IsString() @MaxLength(64) mnoNetwork?: string;
  @IsOptional() @Matches(/^\+255[67]\d{8}$/) payerPhoneE164?: string;
  // Evpay providers send varying envelope fields; permit the common ones so
  // the global whitelist does not reject a valid signed callback.
  @IsOptional() @Allow() resultCode?: string;
  @IsOptional() @Allow() resultDesc?: string;
  @IsOptional() @Allow() transactionId?: string;
  @IsOptional() @Allow() merchantRequestId?: string;
  @IsOptional() @Allow() checkoutRequestId?: string;
  @IsOptional() @Allow() thirdPartyReference?: string;
  @IsOptional() @Allow() conversationId?: string;
  @IsOptional() @Allow() originatorConversationId?: string;
  @IsOptional() @Allow() amount?: string;
  @IsOptional() @Allow() currency?: string;
  @IsOptional() @Allow() msisdn?: string;
  @IsOptional() @Allow() provider?: string;
  @IsOptional() @Allow() transactTime?: string;
}

export class AdminWalletCreditDto {
  @Matches(/^\d{1,15}$/) amountTzs!: string;
  @IsOptional() @IsString() @MaxLength(240) reason?: string;
}
