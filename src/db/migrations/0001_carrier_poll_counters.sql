ALTER TABLE "carrier_configs" ADD COLUMN IF NOT EXISTS "poll_attempts" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "carrier_configs" ADD COLUMN IF NOT EXISTS "poll_errors" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "carrier_configs" ADD COLUMN IF NOT EXISTS "last_polled_at" timestamp;
--> statement-breakpoint
ALTER TABLE "carrier_configs" ADD COLUMN IF NOT EXISTS "last_error_at" timestamp;
--> statement-breakpoint
ALTER TABLE "carrier_configs" ADD COLUMN IF NOT EXISTS "last_error_message" text;
