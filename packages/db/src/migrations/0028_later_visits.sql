ALTER TABLE "contacts" ADD COLUMN "visit_join_refused_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "visitor_sessions" ADD COLUMN "follows_browser" varchar(64);--> statement-breakpoint
ALTER TABLE "visitor_sessions" ADD COLUMN "follow_from" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "visitor_sessions" ADD COLUMN "follow_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "visitor_sessions" ADD COLUMN "language" varchar(35);--> statement-breakpoint
CREATE UNIQUE INDEX "visitor_sessions_follows_uniq" ON "visitor_sessions" USING btree ("follows_browser") WHERE follows_browser IS NOT NULL;