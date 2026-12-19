CREATE TABLE "project_versions" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"ship" integer NOT NULL,
	"outcome" text NOT NULL,
	"fields" jsonb NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"minutes" integer DEFAULT 0 NOT NULL,
	"decided_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rate_counters" (
	"key" text PRIMARY KEY NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	"reset_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
-- Personal details become encrypted text. The app encrypts existing rows right after this runs
-- (see encryptStoredDetails in migrate.ts); until then they read as the plain values they were.
ALTER TABLE "ari_deliveries" ALTER COLUMN "payload" SET DATA TYPE text USING "payload"::text;--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "birthday" SET DATA TYPE text USING "birthday"::text;--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "address" SET DATA TYPE text USING "address"::text;--> statement-breakpoint
ALTER TABLE "ysws_submissions" ALTER COLUMN "payload" SET DATA TYPE text USING "payload"::text;--> statement-breakpoint
ALTER TABLE "project_versions" ADD CONSTRAINT "project_versions_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_versions_project_ship_idx" ON "project_versions" USING btree ("project_id","ship");--> statement-breakpoint
-- Hack Club Auth tokens were saved at login but never used, so they are no longer kept. The
-- columns are only emptied here, so an instance still running the previous release keeps working
-- during a deploy; a later migration can drop them.
UPDATE "users" SET "hca_access_token" = NULL, "hca_refresh_token" = NULL;--> statement-breakpoint
-- An update that was rejected used to leave its content on the approved project. Keep that work
-- as a rejected version and put the approved content back (saved when the update was shipped).
WITH bad AS (
	SELECT p."id", (
		SELECT e."data"->'before' FROM "project_events" e
		WHERE e."project_id" = p."id" AND e."type" = 'submitted' AND e."data" ? 'before'
		ORDER BY e."created_at" DESC, e."id" DESC LIMIT 1
	) AS before
	FROM "projects" p
	WHERE p."status" = 'approved' AND p."ship" > 1 AND NOT EXISTS (
		SELECT 1 FROM "ysws_submissions" s
		WHERE s."project_id" = p."id" AND s."ship" = p."ship" AND s."state" <> 'revoked'
	)
), saved AS (
	INSERT INTO "project_versions" ("project_id", "ship", "outcome", "fields", "note", "decided_at")
	SELECT p."id", p."ship", 'rejected', jsonb_build_object(
		'title', p."title", 'description', p."description", 'repoUrl', p."repo_url",
		'demoUrl', p."demo_url", 'screenshotUrl', p."screenshot_url",
		'aiDeclaration', p."ai_declaration", 'updateDescription', p."update_description",
		'reviewerNote', p."reviewer_note"
	), p."note_to_maker", coalesce(p."decided_at", now())
	FROM "projects" p JOIN bad b ON b."id" = p."id"
	WHERE b.before IS NOT NULL
	RETURNING "project_id"
)
UPDATE "projects" p SET
	"title" = coalesce(b.before->>'title', p."title"),
	"description" = coalesce(b.before->>'description', p."description"),
	"repo_url" = coalesce(b.before->>'repoUrl', p."repo_url"),
	"demo_url" = coalesce(b.before->>'demoUrl', p."demo_url"),
	"screenshot_url" = coalesce(b.before->>'screenshotUrl', p."screenshot_url"),
	"ai_declaration" = coalesce(b.before->>'aiDeclaration', p."ai_declaration"),
	"update_description" = coalesce(b.before->>'updateDescription', p."update_description"),
	"reviewer_note" = coalesce(b.before->>'reviewerNote', p."reviewer_note")
FROM bad b
WHERE p."id" = b."id" AND p."id" IN (SELECT "project_id" FROM saved);--> statement-breakpoint
-- Every ship that is approved right now gets its version.
INSERT INTO "project_versions" ("project_id", "ship", "outcome", "fields", "note", "minutes", "decided_at")
SELECT p."id", p."ship", 'approved', jsonb_build_object(
	'title', p."title", 'description', p."description", 'repoUrl', p."repo_url",
	'demoUrl', p."demo_url", 'screenshotUrl', p."screenshot_url",
	'aiDeclaration', p."ai_declaration", 'updateDescription', p."update_description",
	'reviewerNote', p."reviewer_note"
), p."note_to_maker",
	greatest(0, p."approved_minutes" - CASE WHEN p."ship" > 1 THEN p."banked_minutes" ELSE 0 END),
	coalesce(p."decided_at", now())
FROM "projects" p
WHERE p."status" = 'approved' AND (p."ship" = 1 OR EXISTS (
	SELECT 1 FROM "ysws_submissions" s
	WHERE s."project_id" = p."id" AND s."ship" = p."ship" AND s."state" <> 'revoked'
))
ON CONFLICT DO NOTHING;--> statement-breakpoint
-- Earlier approved ships, from the copy saved each time an update was shipped.
INSERT INTO "project_versions" ("project_id", "ship", "outcome", "fields", "decided_at")
SELECT e."project_id", (e."data"->>'ship')::int - 1, 'approved', e."data"->'before', e."created_at"
FROM "project_events" e
WHERE e."type" = 'submitted' AND e."data" ? 'before' AND (e."data"->>'ship') ~ '^[0-9]+$'
	AND (e."data"->>'ship')::int > 1
ORDER BY e."created_at"
ON CONFLICT DO NOTHING;--> statement-breakpoint
-- Hours for those earlier ships, from the record made when each was approved.
UPDATE "project_versions" v SET "minutes" = s."minutes"
FROM "ysws_submissions" s
WHERE s."project_id" = v."project_id" AND s."ship" = v."ship" AND s."state" <> 'revoked'
	AND v."outcome" = 'approved' AND v."minutes" = 0 AND s."minutes" > 0;
