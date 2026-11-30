-- SokoKuu TZ — Super Admin prepared sponsorship plans.
-- Merchants choose one of these plans from the dashboard ad, pay, and the
-- existing ACTIVE sponsorship logic keeps boosting them in marketplace search.
-- Incremental only: Phase 1-6 and earlier Phase 19 migrations are untouched.

CREATE TABLE IF NOT EXISTS platform_sponsorship_plans (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  code VARCHAR(32) NOT NULL,
  name VARCHAR(120) NOT NULL,
  description VARCHAR(240),
  duration_days INTEGER NOT NULL DEFAULT 1,
  price_tzs BIGINT NOT NULL DEFAULT 0,
  boost_multiplier INTEGER NOT NULL DEFAULT 2,
  is_active BOOLEAN NOT NULL DEFAULT true,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_by_admin_id UUID,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  CONSTRAINT platform_sponsorship_plans_pkey PRIMARY KEY (id),
  CONSTRAINT platform_sponsorship_plans_code_key UNIQUE (code),
  CONSTRAINT platform_sponsorship_plans_duration chk_duration CHECK (duration_days BETWEEN 1 AND 365),
  CONSTRAINT platform_sponsorship_plans_multiplier chk_multiplier CHECK (boost_multiplier BETWEEN 1 AND 100),
  CONSTRAINT platform_sponsorship_plans_price chk_price CHECK (price_tzs >= 0)
);

CREATE INDEX IF NOT EXISTS platform_sponsorship_plans_active_order_idx
  ON platform_sponsorship_plans(is_active, sort_order);

INSERT INTO platform_sponsorship_plans
  (id, code, name, description, duration_days, price_tzs, boost_multiplier, is_active, sort_order)
VALUES
  ('00000000-0000-4000-8000-000000000003', 'DAILY_BOOST', 'Boost ya Siku', 'Ongeza umaarufu wa duka lako sokoni kwa siku moja.', 1, 2000, 2, true, 1),
  ('00000000-0000-4000-8000-000000000004', 'WEEKLY_BOOST', 'Boost ya Wiki', 'Duka lako liendelee kuonekana juu kwenye utafutaji kwa wiki nzima.', 7, 15000, 2, true, 2)
ON CONFLICT (code) DO NOTHING;
