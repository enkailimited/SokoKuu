-- SokoKuu TZ — Super Admin zone creation from the official Tanzania location
-- list, with multi-ward coverage and a stored geographic-estimate provenance.
-- Incremental only: existing Phase 1-6 and Phase 19 migrations are untouched.

ALTER TABLE delivery_zones
  ADD COLUMN IF NOT EXISTS country VARCHAR(60) NOT NULL DEFAULT 'Tanzania',
  ADD COLUMN IF NOT EXISTS district VARCHAR(120),
  ADD COLUMN IF NOT EXISTS covered_streets TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS geo_estimate_source VARCHAR(24) NOT NULL DEFAULT 'MANUAL';

UPDATE delivery_zones
   SET district = 'Dar es Salaam',
       geo_estimate_source = 'MANUAL'
 WHERE district IS NULL;

DO $$
BEGIN
  ALTER TABLE delivery_zones DROP CONSTRAINT IF EXISTS chk_delivery_zone_geo_estimate_source;
  ALTER TABLE delivery_zones
    ADD CONSTRAINT chk_delivery_zone_geo_estimate_source
    CHECK (geo_estimate_source IN ('MANUAL', 'TANZANIA_LOOKUP'));
END $$;

CREATE INDEX IF NOT EXISTS delivery_zones_district_idx ON delivery_zones(region, district);
