CREATE TABLE "site_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"visit_id" text,
	"route" text DEFAULT '' NOT NULL,
	"seconds" integer DEFAULT 0 NOT NULL,
	"detail" text DEFAULT '' NOT NULL,
	"user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "site_events_visit_id_unique" UNIQUE("visit_id")
);
--> statement-breakpoint
ALTER TABLE "site_events" ADD CONSTRAINT "site_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "site_events_kind_created_idx" ON "site_events" USING btree ("kind","created_at");