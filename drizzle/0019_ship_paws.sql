ALTER TABLE "ysws_submissions" ADD COLUMN "earlier_paws" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "ysws_submissions" ADD COLUMN "awarded_paws" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "ysws_submissions" ADD COLUMN "paws_multiplier" double precision DEFAULT 1 NOT NULL;
--> statement-breakpoint
-- Earlier approvals logged the cumulative project target and the actual ledger change.
-- Keep the balance before the first approval and the final award after any corrections.
-- Old events didn't store the rate. Use the pre-switch setting for future edits only.
WITH approvals AS (
	SELECT s.id, e.id AS event_id, (e.data->>'paws')::int AS total,
		(e.data->>'delta')::int AS delta
	FROM ysws_submissions s JOIN project_events e ON e.project_id = s.project_id
	WHERE e.type = 'approved' AND coalesce(e.data->>'ship', '1') = s.ship::text
		AND jsonb_typeof(e.data->'paws') = 'number'
), first_award AS (
	SELECT DISTINCT ON (id) id, total - delta AS prior FROM approvals ORDER BY id, event_id
), last_award AS (
	SELECT DISTINCT ON (id) id, total FROM approvals ORDER BY id, event_id DESC
), snapshots AS (
	SELECT s.id, CASE WHEN s.ship = 1 THEN 0 ELSE coalesce(f.prior, prev.total, 0) END AS prior,
		coalesce(l.total, (
			SELECT sum(delta) FROM paws_ledger WHERE project_id = s.project_id
				AND reason IN ('project_approval', 'project_adjustment', 'project_revoked')
		), 0) AS total
	FROM ysws_submissions s
	LEFT JOIN first_award f ON f.id = s.id
	LEFT JOIN last_award l ON l.id = s.id
	LEFT JOIN ysws_submissions p ON p.project_id = s.project_id AND p.ship = s.ship - 1
	LEFT JOIN last_award prev ON prev.id = p.id
)
UPDATE ysws_submissions s SET earlier_paws = a.prior, awarded_paws = a.total - a.prior,
	paws_multiplier = coalesce((SELECT multiplier FROM event_config WHERE id = 1), 1)
FROM snapshots a WHERE s.id = a.id;
