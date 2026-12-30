DROP INDEX "consent_records_identifier_channel_uniq";--> statement-breakpoint
ALTER TABLE "consent_records" ADD COLUMN "product" varchar(32) DEFAULT 'all' NOT NULL;--> statement-breakpoint
ALTER TABLE "consent_records" ADD COLUMN "reference" varchar(128) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "consent_records" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "consent_records_answer_uniq" ON "consent_records" USING btree ("identifier","channel","product","reference");