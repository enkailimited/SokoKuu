-- Keep the platform finance income feed responsive as service-fee and
-- sponsorship history grows. These match its status filters and newest-first
-- ordering without changing or rebuilding existing business data.
CREATE INDEX IF NOT EXISTS "idx_service_fee_created"
  ON "merchant_service_fee_entries" ("created_at" DESC);

CREATE INDEX IF NOT EXISTS "idx_service_fee_status_created"
  ON "merchant_service_fee_entries" ("settlement_status", "created_at" DESC);

CREATE INDEX IF NOT EXISTS "idx_sponsorship_created"
  ON "merchant_sponsorships" ("created_at" DESC);

CREATE INDEX IF NOT EXISTS "idx_sponsorship_status_created"
  ON "merchant_sponsorships" ("status", "created_at" DESC);
