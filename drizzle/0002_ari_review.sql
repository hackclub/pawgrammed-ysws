CREATE TABLE "ari_deliveries" (
	"delivery_id" text PRIMARY KEY NOT NULL,
	"project_id" text,
	"event" text NOT NULL,
	"outcome" text DEFAULT '' NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "review_justification" jsonb;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "ari_ship_id" text;--> statement-breakpoint
ALTER TABLE "ari_deliveries" ADD CONSTRAINT "ari_deliveries_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ari_deliveries_project_idx" ON "ari_deliveries" USING btree ("project_id");