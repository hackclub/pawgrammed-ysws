CREATE TABLE "slack_onboarding" (
	"channel" text NOT NULL,
	"slack_id" text NOT NULL,
	CONSTRAINT "slack_onboarding_channel_slack_id_pk" PRIMARY KEY("channel","slack_id")
);
--> statement-breakpoint
ALTER TABLE "event_config" ADD COLUMN "slack_baseline_pending" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
-- The old bot recorded no departures. Preserve existing accounts' choices on upgrade.
INSERT INTO slack_onboarding (channel, slack_id)
SELECT DISTINCT upper(c.id), u.slack_id
FROM event_config e
CROSS JOIN LATERAL regexp_split_to_table(e.slack_makers_channel || ',' || e.slack_linked_channels, '[,[:space:]]+') AS c(id)
CROSS JOIN users u
WHERE c.id <> '' AND u.slack_id <> '';
--> statement-breakpoint
-- Also cover Slack-only participants on the first complete membership snapshot.
UPDATE event_config SET slack_baseline_pending = true WHERE slack_linked_channels <> '';
