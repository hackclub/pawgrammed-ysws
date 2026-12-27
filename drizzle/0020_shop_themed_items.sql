-- Shop changes (2026-12-27). The shop lists themed prizes first, cheapest first, then the
-- rest. A themed prize therefore goes just before the first item that costs more than it.
UPDATE "shop_items" SET "description" = 'Get your board made or grab some hardware from JLCPCB, PCBWay, or a parts shop. Rex ate the assembly instructions.', "updated_at" = now() WHERE "id" = 'item_pcb-credits' OR "name" ILIKE 'PCB & Electronics%';
--> statement-breakpoint
-- Make room for the Furcon Ticket Grant (10 paws) among the themed prizes.
UPDATE "shop_items" SET "position" = "position" + 1 WHERE NOT EXISTS (SELECT 1 FROM "shop_items" WHERE "id" = 'item_furcon-ticket-grant') AND "position" >= (SELECT min("position") FROM "shop_items" WHERE "archived_at" IS NULL AND "price" > 10);
--> statement-breakpoint
INSERT INTO "shop_items" ("id", "position", "name", "description", "image", "price", "kind", "hours", "variants", "variant_prices") SELECT 'item_furcon-ticket-grant', coalesce((SELECT min("position") - 1 FROM "shop_items" WHERE "archived_at" IS NULL AND "price" > 10), (SELECT coalesce(max("position"), 0) + 1 FROM "shop_items")), 'Furcon Ticket Grant', 'Money towards a ticket to a furry convention near you. Rex is already queueing for the dealers'' den.', '/images/furcon-ticket-grant.png', 10, 'grant', 2, '{}'::text[], '{}'::integer[] ON CONFLICT ("id") DO NOTHING;
--> statement-breakpoint
-- The postcard was added from the admin page, which puts new items last. Move it up to its
-- place among the themed prizes. Nothing happens when there is no postcard.
WITH card AS (
	SELECT "id", "price", "position" FROM "shop_items"
	WHERE "archived_at" IS NULL AND ("image" = '/images/postcard.webp' OR "name" ILIKE '%postcard%' OR "name" ILIKE '%post card%')
	ORDER BY "position" LIMIT 1
), slot AS (
	SELECT min(s."position") AS pos FROM "shop_items" s, card
	WHERE s."id" <> card."id" AND s."archived_at" IS NULL AND s."price" > card."price" AND s."position" < card."position"
)
UPDATE "shop_items" s SET "position" = CASE WHEN s."id" = card."id" THEN slot.pos ELSE s."position" + 1 END
FROM card, slot
WHERE slot.pos IS NOT NULL AND (s."id" = card."id" OR (s."position" >= slot.pos AND s."position" < card."position"));
