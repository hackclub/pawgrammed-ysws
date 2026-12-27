-- New themed prize (2026-12-27). Themed prizes come first in the shop, cheapest first, so it
-- goes just before the first item that costs more than it.
UPDATE "shop_items" SET "position" = "position" + 1 WHERE NOT EXISTS (SELECT 1 FROM "shop_items" WHERE "id" = 'item_tamagotchi') AND "position" >= (SELECT min("position") FROM "shop_items" WHERE "archived_at" IS NULL AND "price" > 40);
--> statement-breakpoint
INSERT INTO "shop_items" ("id", "position", "name", "description", "image", "price", "kind", "hours", "variants", "variant_prices") SELECT 'item_tamagotchi', coalesce((SELECT min("position") - 1 FROM "shop_items" WHERE "archived_at" IS NULL AND "price" > 40), (SELECT coalesce(max("position"), 0) + 1 FROM "shop_items")), 'Tamagotchi', 'A needy little pixel pet on a keychain. Feed it, clean up after it, and try not to let it beep in class.', '/images/tamagotchi.webp', 40, 'shipment', 8, '{}'::text[], '{}'::integer[] ON CONFLICT ("id") DO NOTHING;
