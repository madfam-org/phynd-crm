DROP INDEX "consent_records_identifier_channel_uniq";--> statement-breakpoint
ALTER TABLE "consent_records" ADD COLUMN "product" varchar(32) DEFAULT 'all' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "consent_records_identifier_channel_product_uniq" ON "consent_records" USING btree ("identifier","channel","product");