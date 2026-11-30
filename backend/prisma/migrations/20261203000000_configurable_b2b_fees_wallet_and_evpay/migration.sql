-- SokoKuu TZ — Double-sided B2B service fees, weekly billing keys, instant/weekly Evpay settlement.
-- Incremental only: no existing Phase 1-6 migration is modified.

ALTER TABLE platform_service_fee_configs
  ADD COLUMN IF NOT EXISTS is_seller_fee_enabled BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS is_buyer_fee_enabled BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS seller_fee_per_unit_tzs BIGINT NOT NULL DEFAULT 10 CHECK (seller_fee_per_unit_tzs >= 0),
  ADD COLUMN IF NOT EXISTS buyer_fee_per_unit_tzs BIGINT NOT NULL DEFAULT 10 CHECK (buyer_fee_per_unit_tzs >= 0),
  ADD COLUMN IF NOT EXISTS seller_target_roles TEXT[] NOT NULL DEFAULT ARRAY['SUPPLIER'],
  ADD COLUMN IF NOT EXISTS buyer_target_roles TEXT[] NOT NULL DEFAULT ARRAY['WHOLESALER'];

-- Buyer-side billing is opt-in: migrations from the legacy single-sided config start disabled.
UPDATE platform_service_fee_configs SET is_buyer_fee_enabled = false;

-- Preserve any admin-configured legacy rate, but adopt the agreed 10 TZS default.
UPDATE platform_service_fee_configs
   SET fee_per_unit_tzs = CASE WHEN fee_per_unit_tzs = 1 THEN 10 ELSE fee_per_unit_tzs END;
UPDATE platform_service_fee_configs
   SET seller_fee_per_unit_tzs = fee_per_unit_tzs,
       buyer_fee_per_unit_tzs = fee_per_unit_tzs;
ALTER TABLE platform_service_fee_configs ALTER COLUMN fee_per_unit_tzs SET DEFAULT 10;

ALTER TABLE platform_boost_configs
  ALTER COLUMN daily_sponsorship_price_tzs SET DEFAULT 2000,
  ALTER COLUMN weekly_sponsorship_price_tzs SET DEFAULT 15000;
UPDATE platform_boost_configs
   SET daily_sponsorship_price_tzs = 2000 WHERE daily_sponsorship_price_tzs = 5000;
UPDATE platform_boost_configs
   SET weekly_sponsorship_price_tzs = 15000 WHERE weekly_sponsorship_price_tzs = 25000;

ALTER TABLE merchant_service_fee_entries
  ADD COLUMN IF NOT EXISTS party_side TEXT,
  ADD COLUMN IF NOT EXISTS party_role TEXT,
  ADD COLUMN IF NOT EXISTS billing_week_key VARCHAR(8),
  ADD COLUMN IF NOT EXISTS settled_via VARCHAR(24),
  ADD COLUMN IF NOT EXISTS wallet_tx_id UUID NULL REFERENCES merchant_wallet_transactions(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS settled_at TIMESTAMPTZ(6);

-- Legacy rows are supplier-side accruals; backfill them before enforcing NOT NULL.
UPDATE merchant_service_fee_entries
   SET party_side = 'SELLER',
       party_role = seller_role,
       billing_week_key = to_char(created_at AT TIME ZONE 'Africa/Dar_es_Salaam', 'IYYY-"W"IW'),
       settled_via = CASE WHEN settlement_status = 'PAID' THEN 'WALLET_AUTO' ELSE NULL END,
       settled_at = CASE WHEN settlement_status = 'PAID' THEN created_at ELSE NULL END
 WHERE party_side IS NULL;

ALTER TABLE merchant_service_fee_entries
  ALTER COLUMN party_side SET DEFAULT 'SELLER',
  ALTER COLUMN party_side SET NOT NULL,
  ALTER COLUMN party_role SET DEFAULT 'SUPPLIER',
  ALTER COLUMN party_role SET NOT NULL,
  ALTER COLUMN billing_week_key SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_fee_entry_party_side') THEN
    ALTER TABLE merchant_service_fee_entries
      ADD CONSTRAINT chk_fee_entry_party_side CHECK (party_side IN ('SELLER','BUYER'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_fee_entry_party_role') THEN
    ALTER TABLE merchant_service_fee_entries
      ADD CONSTRAINT chk_fee_entry_party_role CHECK (party_role IN ('SUPPLIER','WHOLESALER'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_fee_entry_settled_via') THEN
    ALTER TABLE merchant_service_fee_entries
      ADD CONSTRAINT chk_fee_entry_settled_via CHECK (settled_via IS NULL OR settled_via IN ('WALLET_AUTO','EVPAY_INSTANT','EVPAY_WEEKLY'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_fee_entry_week_key') THEN
    ALTER TABLE merchant_service_fee_entries
      ADD CONSTRAINT chk_fee_entry_week_key CHECK (billing_week_key ~ '^[0-9]{4}-W[0-9]{2}$');
  END IF;
END $$;

-- One independent, idempotent ledger row per party of the same order.
ALTER TABLE merchant_service_fee_entries DROP CONSTRAINT IF EXISTS merchant_service_fee_entries_order_id_key;
CREATE UNIQUE INDEX IF NOT EXISTS merchant_service_fee_entries_order_party_key
  ON merchant_service_fee_entries(order_id, business_profile_id, party_side);
CREATE INDEX IF NOT EXISTS merchant_service_fee_entries_week_idx
  ON merchant_service_fee_entries(business_profile_id, billing_week_key, settlement_status);

DO $$
BEGIN
  ALTER TABLE merchant_wallet_transactions DROP CONSTRAINT IF EXISTS merchant_wallet_transactions_tx_type_check;
  ALTER TABLE merchant_wallet_transactions
    ADD CONSTRAINT merchant_wallet_transactions_tx_type_check
    CHECK (tx_type IN ('TOP_UP','FEE_DEDUCTION','FEE_AUTO_DEDUCTION','FEE_INSTANT_PAY','FEE_SETTLEMENT','FEE_WEEKLY_SETTLEMENT','SPONSORED_BOOST','ADMIN_CREDIT'));
  ALTER TABLE merchant_wallet_transactions DROP CONSTRAINT IF EXISTS merchant_wallet_transactions_purpose_check;
  ALTER TABLE merchant_wallet_transactions
    ADD CONSTRAINT merchant_wallet_transactions_purpose_check
    CHECK (purpose IN ('WALLET_TOPUP','PAY_SINGLE_ORDER_FEE','SETTLE_UNBILLED_FEES','SETTLE_WEEKLY_FEES','DAILY_BOOST','WEEKLY_BOOST'));
END $$;
