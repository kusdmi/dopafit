-- Grandfather all accounts present at the cutoff: historically neither a profile
-- nor a measurement proves onboarding. Keep their access; do not backfill measurements.
ALTER TABLE "users" ADD COLUMN "onboarding_completed" boolean DEFAULT true NOT NULL;
--> statement-breakpoint
-- The migration is atomic; only accounts inserted after it start incomplete.
ALTER TABLE "users" ALTER COLUMN "onboarding_completed" SET DEFAULT false;