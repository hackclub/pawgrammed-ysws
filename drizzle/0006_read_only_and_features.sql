ALTER TABLE "event_config" ADD COLUMN "read_only" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "event_config" ADD COLUMN "features" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "event_config" ADD COLUMN "slack_review_channel" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "event_config" ADD COLUMN "slack_makers_channel" text DEFAULT '' NOT NULL;