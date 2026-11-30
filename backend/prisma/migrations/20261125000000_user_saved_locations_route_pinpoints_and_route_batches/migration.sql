-- SokoKuu TZ — Auto-GPS saved locations, main-road route pin-points and zone route batches.
-- Incremental only: no existing Phase 1-6 migration is modified.

CREATE EXTENSION IF NOT EXISTS postgis;

-- ---------------------------------------------------------------------------
-- 1. My Locations (Merchants and End Consumers)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS user_saved_locations (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  business_profile_id UUID NULL REFERENCES business_profiles(id) ON DELETE SET NULL,
  label              VARCHAR(140) NOT NULL,
  location_type      VARCHAR(24) NOT NULL DEFAULT 'SHOP',
  zone_ward          VARCHAR(140) NOT NULL,
  main_road_name     VARCHAR(240) NOT NULL DEFAULT '',
  latitude           DOUBLE PRECISION NOT NULL,
  longitude          DOUBLE PRECISION NOT NULL,
  location           GEOGRAPHY(Point, 4326) NULL,
  route_pin_points   JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_default         BOOLEAN NOT NULL DEFAULT FALSE,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_user_saved_location_type CHECK (location_type IN ('SHOP', 'WAREHOUSE', 'HOME')),
  CONSTRAINT chk_user_saved_location_lat CHECK (latitude BETWEEN -11.75 AND -0.95),
  CONSTRAINT chk_user_saved_location_lng CHECK (longitude BETWEEN 29.30 AND 40.50)
);

CREATE INDEX IF NOT EXISTS idx_user_saved_locations_user ON user_saved_locations(user_id, is_default);
CREATE INDEX IF NOT EXISTS idx_user_saved_locations_business ON user_saved_locations(business_profile_id);
CREATE INDEX IF NOT EXISTS idx_user_saved_locations_geography ON user_saved_locations USING GIST(location);

-- ---------------------------------------------------------------------------
-- 2. Sales lead geo-capture (destination + main-road pin-points)
-- ---------------------------------------------------------------------------
ALTER TABLE soko_leads ADD COLUMN IF NOT EXISTS zone_ward VARCHAR(140);
ALTER TABLE soko_leads ADD COLUMN IF NOT EXISTS main_road_name VARCHAR(240);
ALTER TABLE soko_leads ADD COLUMN IF NOT EXISTS destination_latitude DOUBLE PRECISION;
ALTER TABLE soko_leads ADD COLUMN IF NOT EXISTS destination_longitude DOUBLE PRECISION;
ALTER TABLE soko_leads ADD COLUMN IF NOT EXISTS route_pin_points JSONB NOT NULL DEFAULT '[]'::jsonb;

-- ---------------------------------------------------------------------------
-- 3. Zone route batches and merchant order map links
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS delivery_route_batches (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_code         VARCHAR(64) NOT NULL UNIQUE,
  seller_business_id UUID NOT NULL REFERENCES business_profiles(id) ON DELETE CASCADE,
  zone_ward          VARCHAR(140) NOT NULL,
  scheduled_date     DATE NOT NULL,
  assigned_driver_id UUID NULL REFERENCES users(id) ON DELETE SET NULL,
  status             VARCHAR(24) NOT NULL DEFAULT 'DRAFT',
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_route_batch_status CHECK (status IN ('DRAFT', 'ASSIGNED', 'IN_TRANSIT', 'COMPLETED'))
);

CREATE INDEX IF NOT EXISTS idx_route_batches_seller_date ON delivery_route_batches(seller_business_id, scheduled_date);
CREATE INDEX IF NOT EXISTS idx_route_batches_zone_date ON delivery_route_batches(zone_ward, scheduled_date);

-- scheduled_delivery_date and delivery_zone_ward already exist from Phase 7;
-- the two columns below are new links used by the merchant order map.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS saved_location_id UUID NULL REFERENCES user_saved_locations(id) ON DELETE SET NULL;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS route_batch_id UUID NULL REFERENCES delivery_route_batches(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_orders_saved_location ON orders(saved_location_id);
CREATE INDEX IF NOT EXISTS idx_orders_route_batch ON orders(route_batch_id);
