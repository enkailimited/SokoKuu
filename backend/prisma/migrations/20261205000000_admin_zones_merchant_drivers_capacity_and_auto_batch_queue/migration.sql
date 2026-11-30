-- SokoKuu TZ — Super Admin delivery zones, Merchant-configurable fleet capacity,
-- capacity-aware auto-batching and the capacity-aware driver queue.
-- Incremental only: no existing Phase 1-6 migration is modified.

CREATE TABLE IF NOT EXISTS delivery_zones (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(64) NOT NULL UNIQUE,
  name VARCHAR(140) NOT NULL,
  region VARCHAR(120) NOT NULL DEFAULT 'Dar es Salaam',
  center_latitude DOUBLE PRECISION NOT NULL CHECK (center_latitude BETWEEN -90 AND 90),
  center_longitude DOUBLE PRECISION NOT NULL CHECK (center_longitude BETWEEN -180 AND 180),
  radius_km DOUBLE PRECISION NOT NULL DEFAULT 5.0 CHECK (radius_km > 0),
  covered_wards TEXT[] NOT NULL DEFAULT '{}',
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT chk_delivery_zone_code CHECK (code ~ '^ZONE_[A-Z0-9_]+$')
);
CREATE INDEX IF NOT EXISTS delivery_zones_active_idx ON delivery_zones(is_active, name);

INSERT INTO delivery_zones (id, code, name, center_latitude, center_longitude, covered_wards) VALUES
  ('10000000-0000-4000-8000-000000000001', 'ZONE_KIVULE', 'Kanda ya Kivule', -6.8600, 39.2450, ARRAY['Kivule','Kivule Ward']),
  ('10000000-0000-4000-8000-000000000002', 'ZONE_GONGOLAMBOTO', 'Kanda ya Gongolamboto', -6.8200, 39.2200, ARRAY['Gongolamboto','Gongolamboto Ward']),
  ('10000000-0000-4000-8000-000000000003', 'ZONE_ILALA', 'Kanda ya Ilala', -6.8200, 39.2800, ARRAY['Ilala','Ilala Ward']),
  ('10000000-0000-4000-8000-000000000004', 'ZONE_KARIAKOO', 'Kanda ya Kariakoo', -6.8200, 39.2900, ARRAY['Kariakoo','Kariakoo Ward']),
  ('10000000-0000-4000-8000-000000000005', 'ZONE_MBAGALA', 'Kanda ya Mbagala', -6.9300, 39.2700, ARRAY['Mbagala','Mbagala Ward']),
  ('10000000-0000-4000-8000-000000000006', 'ZONE_TEMEKE', 'Kanda ya Temeke', -6.8700, 39.2900, ARRAY['Temeke','Temeke Ward']),
  ('10000000-0000-4000-8000-000000000007', 'ZONE_KINONDONI', 'Kanda ya Kinondoni', -6.7400, 39.2700, ARRAY['Kinondoni','Kinondoni Ward']),
  ('10000000-0000-4000-8000-000000000008', 'ZONE_UBUNGO', 'Kanda ya Ubungo', -6.7900, 39.2100, ARRAY['Ubungo','Ubungo Ward'])
ON CONFLICT (code) DO NOTHING;

ALTER TABLE business_profiles
  ADD COLUMN IF NOT EXISTS delivery_zone_id UUID NULL REFERENCES delivery_zones(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS default_unassigned_batch_max_cartons INTEGER NOT NULL DEFAULT 80 CHECK (default_unassigned_batch_max_cartons > 0),
  ADD COLUMN IF NOT EXISTS vehicle_capacity_presets JSONB NOT NULL DEFAULT '{"BODA":10,"BAJAJI":25,"KIRIKUU":80,"CANTER":300,"TRUCK":1000}'::jsonb;

ALTER TABLE user_saved_locations
  ADD COLUMN IF NOT EXISTS delivery_zone_id UUID NULL REFERENCES delivery_zones(id) ON DELETE SET NULL;

ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS delivery_zone_id UUID NULL REFERENCES delivery_zones(id) ON DELETE SET NULL;

ALTER TABLE delivery_route_batches
  ADD COLUMN IF NOT EXISTS delivery_zone_id UUID NULL REFERENCES delivery_zones(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS auto_created BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS total_orders_count INTEGER NOT NULL DEFAULT 0 CHECK (total_orders_count >= 0),
  ADD COLUMN IF NOT EXISTS total_cartons_count INTEGER NOT NULL DEFAULT 0 CHECK (total_cartons_count >= 0),
  ADD COLUMN IF NOT EXISTS max_carton_limit INTEGER NOT NULL DEFAULT 80 CHECK (max_carton_limit > 0),
  ADD COLUMN IF NOT EXISTS total_value_tzs BIGINT NOT NULL DEFAULT 0 CHECK (total_value_tzs >= 0),
  ADD COLUMN IF NOT EXISTS recommended_vehicle_type VARCHAR(24),
  ADD COLUMN IF NOT EXISTS queue_position INTEGER NOT NULL DEFAULT 1 CHECK (queue_position > 0),
  ADD COLUMN IF NOT EXISTS route_sequence JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS assigned_driver_ids TEXT[] NOT NULL DEFAULT '{}';

DO $$
BEGIN
  ALTER TABLE delivery_route_batches DROP CONSTRAINT IF EXISTS chk_route_batch_status;
  ALTER TABLE delivery_route_batches
    ADD CONSTRAINT chk_route_batch_status CHECK (status IN ('FORMING','QUEUED','DRAFT','ASSIGNED','IN_TRANSIT','COMPLETED'));
END $$;

CREATE TABLE IF NOT EXISTS merchant_driver_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_profile_id UUID NOT NULL REFERENCES business_profiles(id) ON DELETE CASCADE,
  driver_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  vehicle_type VARCHAR(24) NOT NULL DEFAULT 'BODA',
  max_carton_capacity INTEGER NOT NULL DEFAULT 10 CHECK (max_carton_capacity > 0),
  plate_number VARCHAR(32),
  fleet_status VARCHAR(24) NOT NULL DEFAULT 'ACTIVE',
  is_driver_online BOOLEAN NOT NULL DEFAULT true,
  active_batch_count INTEGER NOT NULL DEFAULT 0 CHECK (active_batch_count >= 0),
  last_dispatched_at TIMESTAMPTZ(6),
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT uq_merchant_driver_link UNIQUE (business_profile_id, driver_user_id),
  CONSTRAINT chk_merchant_driver_vehicle CHECK (vehicle_type IN ('BODA','BAJAJI','KIRIKUU','CANTER','TRUCK')),
  CONSTRAINT chk_merchant_driver_fleet_status CHECK (fleet_status IN ('ACTIVE','PAUSED','REMOVED'))
);
CREATE INDEX IF NOT EXISTS merchant_driver_links_available_idx
  ON merchant_driver_links(business_profile_id, fleet_status, is_driver_online, max_carton_capacity);

-- Bind existing saved locations and orders by ward/landmark where possible.
UPDATE user_saved_locations l
   SET delivery_zone_id = z.id
  FROM delivery_zones z
 WHERE l.delivery_zone_id IS NULL
   AND (lower(l.zone_ward) = lower(z.name)
        OR lower(l.zone_ward) = ANY(SELECT lower(unnest(z.covered_wards))));

UPDATE business_profiles b
   SET delivery_zone_id = z.id
  FROM delivery_zones z
 WHERE b.delivery_zone_id IS NULL
   AND (lower(b.ward) = lower(z.name)
        OR lower(COALESCE(b.ward_name, '')) = lower(z.name)
        OR lower(b.ward) = ANY(SELECT lower(unnest(z.covered_wards))));

UPDATE orders o
   SET delivery_zone_id = COALESCE(l.delivery_zone_id, b.delivery_zone_id)
  FROM user_saved_locations l, business_profiles b
 WHERE o.delivery_zone_id IS NULL
   AND o.saved_location_id = l.id
   AND o.seller_business_id = b.id;

UPDATE delivery_route_batches rb
   SET delivery_zone_id = COALESCE(
         (SELECT o.delivery_zone_id
            FROM orders o
           WHERE o.route_batch_id = rb.id
             AND o.delivery_zone_id IS NOT NULL
           ORDER BY o.created_at DESC
           LIMIT 1),
         b.delivery_zone_id),
       total_orders_count = (SELECT COUNT(*)::int FROM orders o2 WHERE o2.route_batch_id = rb.id),
       total_cartons_count = COALESCE((SELECT SUM(oi.quantity)::int FROM orders o2 JOIN order_items oi ON oi.order_id = o2.id WHERE o2.route_batch_id = rb.id), 0),
       max_carton_limit = COALESCE(b.default_unassigned_batch_max_cartons, 80),
       total_value_tzs = COALESCE((SELECT SUM(o3.expected_total_tzs)::bigint FROM orders o3 WHERE o3.route_batch_id = rb.id), 0)
  FROM business_profiles b
 WHERE rb.seller_business_id = b.id;
