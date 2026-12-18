ALTER TABLE "event_config" ADD COLUMN "start_unlocked_for" date;--> statement-breakpoint
-- The current start date counts as already reached, so deploying this doesn't switch off a
-- read-only mode an admin turned on after the event started.
UPDATE "event_config" SET "start_unlocked_for" = "start_date";
