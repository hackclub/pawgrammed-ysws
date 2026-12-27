-- "Adopt an Axolotl" was priced for AdoptAxolotl's $10 dinner kit. It is now the real thing:
-- their $30 one-month adoption, where the maker names the axolotl.
UPDATE "shop_items" SET "price" = 30, "hours" = 6, "description" = 'Adopt a real axolotl for a month! It lives in the AdoptAxolotl colony at UNAM in Mexico City, and you get to pick its name and whether it is a girl or a boy. By email you get its adoption certificate, its very own ID card, a poster of axolotl anatomy and a thank-you letter. Put the name and girl/boy in the order notes.', "updated_at" = now() WHERE "id" = 'item_adopt-an-axolotl';
--> statement-breakpoint
-- Themed prizes are listed cheapest first, so it moves down to sit with the other 30-paw ones:
-- just before the first item after it that costs more.
WITH it AS (
	SELECT "id", "position" FROM "shop_items" WHERE "id" = 'item_adopt-an-axolotl' AND "archived_at" IS NULL
), slot AS (
	SELECT min(s."position") AS pos FROM "shop_items" s, it
	WHERE s."archived_at" IS NULL AND s."price" > 30 AND s."position" > it."position"
)
UPDATE "shop_items" s SET "position" = CASE WHEN s."id" = it."id" THEN slot.pos - 1 ELSE s."position" - 1 END
FROM it, slot
WHERE slot.pos IS NOT NULL AND (s."id" = it."id" OR (s."position" > it."position" AND s."position" < slot.pos));
