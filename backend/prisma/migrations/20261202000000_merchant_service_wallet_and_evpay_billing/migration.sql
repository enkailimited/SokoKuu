ALTER TABLE platform_service_fee_configs
  ADD COLUMN IF NOT EXISTS min_payment_threshold_tzs BIGINT NOT NULL DEFAULT 1000 CHECK (min_payment_threshold_tzs >= 0),
  ADD COLUMN IF NOT EXISTS pass_through_gateway_fee BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS gateway_fee_bps INTEGER NOT NULL DEFAULT 200 CHECK (gateway_fee_bps BETWEEN 0 AND 9999);

ALTER TABLE business_profiles
  ADD COLUMN IF NOT EXISTS service_wallet_balance_tzs BIGINT NOT NULL DEFAULT 0 CHECK (service_wallet_balance_tzs >= 0);

CREATE TABLE IF NOT EXISTS merchant_wallet_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_profile_id UUID NOT NULL REFERENCES business_profiles(id) ON DELETE RESTRICT,
  tx_ref VARCHAR(80) NOT NULL UNIQUE,
  external_provider_ref VARCHAR(128) UNIQUE,
  tx_type VARCHAR(32) NOT NULL CHECK (tx_type IN ('TOP_UP','FEE_DEDUCTION','FEE_SETTLEMENT','SPONSORED_BOOST','ADMIN_CREDIT')),
  purpose VARCHAR(32) NOT NULL CHECK (purpose IN ('WALLET_TOPUP','SETTLE_UNBILLED_FEES','DAILY_BOOST','WEEKLY_BOOST')),
  base_amount_tzs BIGINT NOT NULL CHECK (base_amount_tzs >= 0),
  gateway_fee_tzs BIGINT NOT NULL DEFAULT 0 CHECK (gateway_fee_tzs >= 0),
  total_charged_tzs BIGINT NOT NULL CHECK (total_charged_tzs >= base_amount_tzs),
  mno_network VARCHAR(24) CHECK (mno_network IS NULL OR mno_network IN ('MPESA','MIXX','AIRTEL','HALOPESA')),
  payer_phone_e164 VARCHAR(16),
  status VARCHAR(24) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','COMPLETED','FAILED')),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ(6)
);
CREATE INDEX IF NOT EXISTS merchant_wallet_transactions_business_created_idx ON merchant_wallet_transactions(business_profile_id, created_at DESC);
CREATE INDEX IF NOT EXISTS merchant_wallet_transactions_business_status_idx ON merchant_wallet_transactions(business_profile_id, status);
