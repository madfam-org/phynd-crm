DROP INDEX "visitor_sessions_external_id_uniq";--> statement-breakpoint
ALTER TABLE "visitor_sessions" ADD COLUMN "product" varchar(50) DEFAULT 'unknown' NOT NULL;--> statement-breakpoint
ALTER TABLE "visitor_sessions" ADD COLUMN "attached_at" timestamp with time zone;--> statement-breakpoint
-- Say which rows are Avala's: every page they hold is on avala.studio. Only the
-- new column is written; no row is deleted, unlinked or joined to anyone.
UPDATE "visitor_sessions" s SET "product" = 'avala'
WHERE EXISTS (SELECT 1 FROM "visitor_page_views" v WHERE v."session_id" = s."id")
  AND NOT EXISTS (
    SELECT 1 FROM "visitor_page_views" v
    WHERE v."session_id" = s."id" AND v."url" !~* '^https?://([a-z0-9-]+\.)*avala\.studio([/?#]|$)'
  );--> statement-breakpoint
CREATE UNIQUE INDEX "visitor_sessions_browser_uniq" ON "visitor_sessions" USING btree ("product","external_session_id") WHERE contact_id IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "visitor_sessions_attached_uniq" ON "visitor_sessions" USING btree ("external_session_id") WHERE attached_at IS NOT NULL;
