-- The old app saved its fallback picture as the relative path "images/rex_main_front.png",
-- which breaks under /dashboard. Clear non-https avatars so the app shows Rex by default.
UPDATE "users" SET "avatar_url" = NULL WHERE "avatar_url" IS NOT NULL AND "avatar_url" NOT LIKE 'https://%';
