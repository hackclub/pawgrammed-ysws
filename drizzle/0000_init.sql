CREATE TYPE "public"."cancelled_by" AS ENUM('maker', 'admin');--> statement-breakpoint
CREATE TYPE "public"."order_status" AS ENUM('pending', 'shipped', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."paws_reason" AS ENUM('project_approval', 'project_adjustment', 'project_revoked', 'shop_order', 'order_refund', 'manual_grant', 'manual_deduct', 'legacy_import');--> statement-breakpoint
CREATE TYPE "public"."project_status" AS ENUM('draft', 'submitted', 'changes_requested', 'approved', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."role" AS ENUM('maker', 'admin');--> statement-breakpoint
CREATE TYPE "public"."submission_state" AS ENUM('queued', 'blocked', 'sent', 'unified_synced', 'error', 'needs_manual_fix', 'revoked');--> statement-breakpoint
CREATE TABLE "event_config" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"event_name" text NOT NULL,
	"submissions_open" boolean DEFAULT true NOT NULL,
	"resubmissions_open" boolean DEFAULT true NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"multiplier" double precision DEFAULT 1 NOT NULL,
	"max_paws_cap" integer DEFAULT 25 NOT NULL,
	"announcement" text DEFAULT '' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "event_config_singleton" CHECK ("event_config"."id" = 1),
	CONSTRAINT "event_config_multiplier_check" CHECK ("event_config"."multiplier" > 0),
	CONSTRAINT "event_config_cap_check" CHECK ("event_config"."max_paws_cap" > 0)
);
--> statement-breakpoint
CREATE TABLE "legacy_imports" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"summary" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"type" text NOT NULL,
	"title" text NOT NULL,
	"message" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"read_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "orders" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"item_id" text NOT NULL,
	"item_name" text NOT NULL,
	"item_image" text DEFAULT '' NOT NULL,
	"variant" text NOT NULL,
	"quantity" smallint NOT NULL,
	"unit_price" integer NOT NULL,
	"total_paws" integer NOT NULL,
	"address" text NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"status" "order_status" DEFAULT 'pending' NOT NULL,
	"tracking_number" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"shipped_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" "cancelled_by",
	CONSTRAINT "orders_quantity_check" CHECK ("orders"."quantity" BETWEEN 1 AND 10),
	CONSTRAINT "orders_total_check" CHECK ("orders"."total_paws" = "orders"."unit_price" * "orders"."quantity")
);
--> statement-breakpoint
CREATE TABLE "paws_ledger" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"delta" integer NOT NULL,
	"reason" "paws_reason" NOT NULL,
	"project_id" text,
	"order_id" text,
	"actor_id" uuid,
	"note" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "paws_ledger_delta_check" CHECK ("paws_ledger"."delta" <> 0)
);
--> statement-breakpoint
CREATE TABLE "project_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"actor_id" uuid,
	"type" text NOT NULL,
	"message" text DEFAULT '' NOT NULL,
	"internal" boolean DEFAULT false NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "projects" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"repo_url" text DEFAULT '' NOT NULL,
	"demo_url" text DEFAULT '' NOT NULL,
	"screenshot_url" text DEFAULT '' NOT NULL,
	"ai_declaration" text DEFAULT '' NOT NULL,
	"is_prior_project" boolean DEFAULT false NOT NULL,
	"update_description" text DEFAULT '' NOT NULL,
	"hackatime_projects" text[] DEFAULT '{}'::text[] NOT NULL,
	"seconds_logged" integer DEFAULT 0 NOT NULL,
	"status" "project_status" DEFAULT 'draft' NOT NULL,
	"approved_minutes" integer DEFAULT 0 NOT NULL,
	"note_to_maker" text DEFAULT '' NOT NULL,
	"duplicate_justification" text DEFAULT '' NOT NULL,
	"reviewer_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"submitted_at" timestamp with time zone,
	"decided_at" timestamp with time zone,
	CONSTRAINT "projects_approved_minutes_check" CHECK ("projects"."approved_minutes" >= 0)
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shop_items" (
	"id" text PRIMARY KEY NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"image" text DEFAULT '' NOT NULL,
	"price" integer NOT NULL,
	"hours" integer DEFAULT 0 NOT NULL,
	"variants" text[] DEFAULT '{}'::text[] NOT NULL,
	"in_stock" boolean DEFAULT true NOT NULL,
	"stock" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "shop_items_price_check" CHECK ("shop_items"."price" > 0),
	CONSTRAINT "shop_items_stock_check" CHECK ("shop_items"."stock" IS NULL OR "shop_items"."stock" >= 0)
);
--> statement-breakpoint
CREATE TABLE "uploads" (
	"name" text PRIMARY KEY NOT NULL,
	"mime" text NOT NULL,
	"data" "bytea" NOT NULL,
	"user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"hca_id" text NOT NULL,
	"email" text NOT NULL,
	"first_name" text DEFAULT '' NOT NULL,
	"last_name" text DEFAULT '' NOT NULL,
	"name" text DEFAULT '' NOT NULL,
	"nickname" text DEFAULT '' NOT NULL,
	"slack_id" text,
	"slack_handle" text DEFAULT '' NOT NULL,
	"avatar_url" text,
	"role" "role" DEFAULT 'maker' NOT NULL,
	"verification_status" text,
	"ysws_eligible" boolean DEFAULT false NOT NULL,
	"eligibility_checked_at" timestamp with time zone,
	"birthday" date,
	"phone" text,
	"address" jsonb,
	"hca_access_token" text,
	"hca_refresh_token" text,
	"hackatime_id" text,
	"hackatime_token" text,
	"hackatime_slack_id" text,
	"hackatime_github" text,
	"hackatime_connected_at" timestamp with time zone,
	"hackatime_trust_level" text,
	"hackatime_checked_at" timestamp with time zone,
	"hackatime_banned_at" timestamp with time zone,
	"hackatime_seconds" integer DEFAULT 0 NOT NULL,
	"hackatime_projects" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_login_at" timestamp with time zone,
	CONSTRAINT "users_hca_id_unique" UNIQUE("hca_id"),
	CONSTRAINT "users_hackatime_id_unique" UNIQUE("hackatime_id")
);
--> statement-breakpoint
CREATE TABLE "ysws_submissions" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"state" "submission_state" DEFAULT 'queued' NOT NULL,
	"record_id" text,
	"airtable_table" text,
	"pushed_minutes" integer,
	"ysws_record_id" text,
	"unified_submitting" boolean,
	"error" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"payload" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_attempt_at" timestamp with time zone,
	"sent_at" timestamp with time zone,
	"first_submitted_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "ysws_submissions_project_id_unique" UNIQUE("project_id")
);
--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_item_id_shop_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."shop_items"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paws_ledger" ADD CONSTRAINT "paws_ledger_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paws_ledger" ADD CONSTRAINT "paws_ledger_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paws_ledger" ADD CONSTRAINT "paws_ledger_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paws_ledger" ADD CONSTRAINT "paws_ledger_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_events" ADD CONSTRAINT "project_events_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_events" ADD CONSTRAINT "project_events_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_reviewer_id_users_id_fk" FOREIGN KEY ("reviewer_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "uploads" ADD CONSTRAINT "uploads_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ysws_submissions" ADD CONSTRAINT "ysws_submissions_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "notifications_user_idx" ON "notifications" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "orders_user_idx" ON "orders" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "orders_status_idx" ON "orders" USING btree ("status");--> statement-breakpoint
CREATE INDEX "paws_ledger_user_idx" ON "paws_ledger" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "paws_ledger_project_idx" ON "paws_ledger" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "project_events_project_idx" ON "project_events" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE INDEX "projects_user_idx" ON "projects" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "projects_status_idx" ON "projects" USING btree ("status");--> statement-breakpoint
CREATE INDEX "sessions_user_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "sessions_expires_idx" ON "sessions" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "users_email_idx" ON "users" USING btree (lower("email"));--> statement-breakpoint
CREATE INDEX "users_slack_id_idx" ON "users" USING btree ("slack_id");--> statement-breakpoint
CREATE INDEX "ysws_submissions_state_idx" ON "ysws_submissions" USING btree ("state");