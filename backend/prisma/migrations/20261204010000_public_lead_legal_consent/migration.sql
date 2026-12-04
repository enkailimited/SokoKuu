ALTER TABLE "soko_leads"
  ADD COLUMN "privacy_consent_at" TIMESTAMPTZ(6),
  ADD COLUMN "terms_accepted_at" TIMESTAMPTZ(6),
  ADD COLUMN "legal_policy_version" VARCHAR(32);
