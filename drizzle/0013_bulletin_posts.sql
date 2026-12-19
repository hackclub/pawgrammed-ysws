CREATE TABLE "bulletin_posts" (
	"ts" text PRIMARY KEY NOT NULL,
	"channel" text NOT NULL,
	"author" text DEFAULT '' NOT NULL,
	"author_avatar" text,
	"html" text NOT NULL,
	"posted_at" timestamp with time zone NOT NULL,
	"edited" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "event_config" ADD COLUMN "slack_bulletin_channel" text DEFAULT '' NOT NULL;--> statement-breakpoint
CREATE INDEX "bulletin_posts_posted_idx" ON "bulletin_posts" USING btree ("posted_at");--> statement-breakpoint
UPDATE "event_config" SET "slack_bulletin_channel" = 'C0C9FER09LM' WHERE "id" = 1;
