ALTER TYPE packaging_unit ADD VALUE IF NOT EXISTS 'CRATE';
CREATE TABLE platform_service_fee_configs (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), is_enabled BOOLEAN NOT NULL DEFAULT false,
 fee_per_unit_tzs BIGINT NOT NULL DEFAULT 1 CHECK (fee_per_unit_tzs >= 0),
 applicable_roles TEXT[] NOT NULL DEFAULT ARRAY['SUPPLIER','WHOLESALER'] CHECK (applicable_roles <@ ARRAY['SUPPLIER','WHOLESALER']::text[]),
 eligible_unit_codes TEXT[] NOT NULL DEFAULT ARRAY['CARTON','CRATE'],
 updated_by_admin_id UUID, updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX service_fee_config_singleton ON platform_service_fee_configs ((true));
INSERT INTO platform_service_fee_configs(id) VALUES ('00000000-0000-4000-8000-000000000001');
CREATE TABLE merchant_service_fee_entries (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), business_profile_id UUID NOT NULL REFERENCES business_profiles(id),
 order_id UUID NOT NULL UNIQUE REFERENCES orders(id), seller_role TEXT NOT NULL CHECK (seller_role IN ('SUPPLIER','WHOLESALER')),
 eligible_unit_count INTEGER NOT NULL CHECK (eligible_unit_count > 0), rate_per_unit_tzs BIGINT NOT NULL CHECK (rate_per_unit_tzs >= 0),
 total_fee_tzs BIGINT NOT NULL CHECK (total_fee_tzs = eligible_unit_count::bigint * rate_per_unit_tzs),
 settlement_status TEXT NOT NULL DEFAULT 'UNBILLED' CHECK (settlement_status IN ('UNBILLED','INVOICED','PAID')),
 created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX merchant_service_fee_entries_business_profile_id_settlement_idx ON merchant_service_fee_entries(business_profile_id, settlement_status);
CREATE TABLE platform_boost_configs (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), is_sponsored_boost_enabled BOOLEAN NOT NULL DEFAULT false,
 organic_velocity_weight INTEGER NOT NULL DEFAULT 40 CHECK (organic_velocity_weight >= 0),
 proximity_weight INTEGER NOT NULL DEFAULT 35 CHECK (proximity_weight >= 0),
 sponsored_boost_weight INTEGER NOT NULL DEFAULT 100 CHECK (sponsored_boost_weight >= 0),
 daily_sponsorship_price_tzs BIGINT NOT NULL DEFAULT 5000 CHECK (daily_sponsorship_price_tzs >= 0),
 weekly_sponsorship_price_tzs BIGINT NOT NULL DEFAULT 25000 CHECK (weekly_sponsorship_price_tzs >= 0),
 daily_boost_multiplier INTEGER NOT NULL DEFAULT 2 CHECK (daily_boost_multiplier > 0),
 weekly_boost_multiplier INTEGER NOT NULL DEFAULT 2 CHECK (weekly_boost_multiplier > 0),
 updated_by_admin_id UUID, updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX boost_config_singleton ON platform_boost_configs ((true));
INSERT INTO platform_boost_configs(id) VALUES ('00000000-0000-4000-8000-000000000002');
CREATE TABLE merchant_sponsorships (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), business_profile_id UUID NOT NULL REFERENCES business_profiles(id),
 tier_code TEXT NOT NULL CHECK (tier_code IN ('DAILY_BOOST','WEEKLY_BOOST','CUSTOM')),
 boost_multiplier INTEGER NOT NULL DEFAULT 2 CHECK (boost_multiplier > 0),
 amount_paid_tzs BIGINT NOT NULL CHECK (amount_paid_tzs >= 0),
 status TEXT NOT NULL DEFAULT 'PENDING_PAYMENT' CHECK (status IN ('PENDING_PAYMENT','ACTIVE','EXPIRED','CANCELLED')),
 starts_at TIMESTAMPTZ(6) NOT NULL, expires_at TIMESTAMPTZ(6) NOT NULL,
 approved_by_admin_id UUID, created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(), CHECK (expires_at > starts_at)
);
CREATE INDEX merchant_sponsorships_business_profile_id_status_expires_at_idx ON merchant_sponsorships(business_profile_id,status,expires_at);
CREATE INDEX orders_seller_delivered_ranking_idx ON orders(seller_business_id,delivered_at) WHERE status='DELIVERED';
