CREATE TYPE "public"."item_kind" AS ENUM('shipment', 'grant');--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "item_kind" "item_kind" DEFAULT 'shipment' NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "fulfilment_note" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "shop_items" ADD COLUMN "kind" "item_kind" DEFAULT 'shipment' NOT NULL;--> statement-breakpoint
UPDATE "shop_items" SET "kind" = 'grant' WHERE "name" ILIKE '%grant%';--> statement-breakpoint
UPDATE "orders" SET "item_kind" = "shop_items"."kind" FROM "shop_items" WHERE "shop_items"."id" = "orders"."item_id";
