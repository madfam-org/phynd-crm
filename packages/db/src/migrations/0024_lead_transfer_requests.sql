CREATE TABLE "lead_transfer_requests" (
	"id" text PRIMARY KEY NOT NULL,
	"lead_id" text NOT NULL,
	"from_owner_id" text,
	"to_owner_id" text NOT NULL,
	"requested_by" text NOT NULL,
	"reason" text NOT NULL,
	"status" varchar(20) DEFAULT 'pending' NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"decision_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lead_transfer_requests_status_check" CHECK ("lead_transfer_requests"."status" in ('pending', 'approved', 'declined', 'cancelled')),
	CONSTRAINT "lead_transfer_requests_decided_check" CHECK (("lead_transfer_requests"."status" = 'pending') = ("lead_transfer_requests"."decided_at" is null))
);
--> statement-breakpoint
ALTER TABLE "lead_transfer_requests" ADD CONSTRAINT "lead_transfer_requests_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_transfer_requests" ADD CONSTRAINT "lead_transfer_requests_from_owner_id_users_id_fk" FOREIGN KEY ("from_owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_transfer_requests" ADD CONSTRAINT "lead_transfer_requests_to_owner_id_users_id_fk" FOREIGN KEY ("to_owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_transfer_requests" ADD CONSTRAINT "lead_transfer_requests_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_transfer_requests" ADD CONSTRAINT "lead_transfer_requests_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "lead_transfer_requests_one_pending_per_lead" ON "lead_transfer_requests" USING btree ("lead_id") WHERE "lead_transfer_requests"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "lead_transfer_requests_status_created_idx" ON "lead_transfer_requests" USING btree ("status","created_at");