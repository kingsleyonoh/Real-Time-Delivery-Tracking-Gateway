CREATE TABLE "carrier_configs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"carrier" text NOT NULL,
	"poll_interval_ms" integer DEFAULT 60000 NOT NULL,
	"max_retries" integer DEFAULT 3 NOT NULL,
	"backoff_base_ms" integer DEFAULT 1000 NOT NULL,
	"enabled" boolean DEFAULT true,
	"api_base_url" text NOT NULL,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now(),
	CONSTRAINT "carrier_configs_carrier_unique" UNIQUE("carrier")
);
--> statement-breakpoint
CREATE TABLE "shipments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tracking_number" text NOT NULL,
	"carrier" text NOT NULL,
	"current_status" text NOT NULL,
	"origin" jsonb,
	"destination" jsonb,
	"estimated_delivery" timestamp,
	"last_event_at" timestamp,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now(),
	"deleted_at" timestamp,
	CONSTRAINT "shipments_tracking_number_carrier_unique" UNIQUE("tracking_number","carrier")
);
--> statement-breakpoint
CREATE TABLE "tracking_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shipment_id" uuid NOT NULL,
	"dedup_key" text NOT NULL,
	"carrier" text NOT NULL,
	"carrier_status" text NOT NULL,
	"normalized_status" text NOT NULL,
	"location" text,
	"description" text,
	"carrier_timestamp" timestamp NOT NULL,
	"received_at" timestamp DEFAULT now(),
	"raw_payload" jsonb NOT NULL,
	CONSTRAINT "tracking_events_dedup_key_unique" UNIQUE("dedup_key")
);
--> statement-breakpoint
ALTER TABLE "tracking_events" ADD CONSTRAINT "tracking_events_shipment_id_shipments_id_fk" FOREIGN KEY ("shipment_id") REFERENCES "public"."shipments"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "shipments_carrier_idx" ON "shipments" USING btree ("carrier");--> statement-breakpoint
CREATE INDEX "shipments_current_status_idx" ON "shipments" USING btree ("current_status");--> statement-breakpoint
CREATE INDEX "tracking_events_shipment_id_idx" ON "tracking_events" USING btree ("shipment_id");--> statement-breakpoint
CREATE INDEX "tracking_events_dedup_key_idx" ON "tracking_events" USING btree ("dedup_key");--> statement-breakpoint
CREATE INDEX "tracking_events_carrier_timestamp_idx" ON "tracking_events" USING btree ("carrier_timestamp");