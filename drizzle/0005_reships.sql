ALTER TABLE "ysws_submissions" DROP CONSTRAINT "ysws_submissions_project_id_unique";--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "ship" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "banked_minutes" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "credited_seconds" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "credited_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "ysws_submissions" ADD COLUMN "ship" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "ysws_submissions" ADD COLUMN "minutes" integer;--> statement-breakpoint
ALTER TABLE "ysws_submissions" ADD COLUMN "logged_seconds" integer;--> statement-breakpoint
ALTER TABLE "ysws_submissions" ADD COLUMN "earlier_minutes" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "ysws_submissions" ADD COLUMN "window_start" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "ysws_submissions_project_ship_idx" ON "ysws_submissions" USING btree ("project_id","ship");--> statement-breakpoint
-- Existing approvals are ship 1: their record holds the whole approved time, and new work for a
-- re-ship is counted from the time logged when they were approved.
UPDATE "projects" SET "credited_seconds" = "seconds_logged", "credited_at" = "decided_at" WHERE "status" = 'approved';--> statement-breakpoint
UPDATE "ysws_submissions" s SET "minutes" = p."approved_minutes", "logged_seconds" = p."seconds_logged" FROM "projects" p WHERE p."id" = s."project_id";
