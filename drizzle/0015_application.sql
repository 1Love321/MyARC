CREATE TABLE "application" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid DEFAULT nullif(current_setting('app.club_id', true), '')::uuid NOT NULL,
	"membership_type_id" uuid NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"call_sign" text,
	"license_class" text,
	"license_expires_on" date,
	"license_lookup" text,
	"answers" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"price_cents" integer,
	"submitted_at" timestamp with time zone,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "application_club_id_id_unique" UNIQUE("club_id","id"),
	CONSTRAINT "application_status" CHECK ("application"."status" in ('draft', 'submitted', 'waiting_for_payment', 'waiting_for_approval', 'needs_information', 'approved', 'rejected')),
	CONSTRAINT "application_license_lookup" CHECK ("application"."license_lookup" is null or "application"."license_lookup" in ('found', 'not_found')),
	CONSTRAINT "application_answers" CHECK (jsonb_typeof("application"."answers") = 'object'),
	CONSTRAINT "application_price" CHECK ("application"."price_cents" is null or "application"."price_cents" >= 0)
);
--> statement-breakpoint
ALTER TABLE "application" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "application_event" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid DEFAULT nullif(current_setting('app.club_id', true), '')::uuid NOT NULL,
	"application_id" uuid NOT NULL,
	"actor" text NOT NULL,
	"from_status" text,
	"to_status" text,
	"message" text DEFAULT '' NOT NULL,
	"from_applicant" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "application_event_change" CHECK (("application_event"."to_status" is not null) or ("application_event"."from_status" is null and "application_event"."message" <> ''))
);
--> statement-breakpoint
ALTER TABLE "application_event" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "application" ADD CONSTRAINT "application_club_id_club_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."club"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "application" ADD CONSTRAINT "application_type_fk" FOREIGN KEY ("club_id","membership_type_id") REFERENCES "public"."membership_type"("club_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "application_event" ADD CONSTRAINT "application_event_club_id_club_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."club"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "application_event" ADD CONSTRAINT "application_event_application_fk" FOREIGN KEY ("club_id","application_id") REFERENCES "public"."application"("club_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "application_status_idx" ON "application" USING btree ("club_id","status");--> statement-breakpoint
CREATE INDEX "application_event_application_idx" ON "application_event" USING btree ("club_id","application_id","created_at");--> statement-breakpoint
CREATE POLICY "club_isolation" ON "application" AS PERMISSIVE FOR ALL TO public USING ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid) WITH CHECK ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "club_isolation" ON "application_event" AS PERMISSIVE FOR ALL TO public USING ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid) WITH CHECK ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid);