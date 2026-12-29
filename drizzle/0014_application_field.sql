CREATE TABLE "application_field" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid DEFAULT nullif(current_setting('app.club_id', true), '')::uuid NOT NULL,
	"membership_type_id" uuid NOT NULL,
	"label" text NOT NULL,
	"help_text" text DEFAULT '' NOT NULL,
	"kind" text NOT NULL,
	"choices" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"required" boolean DEFAULT false NOT NULL,
	"position" integer NOT NULL,
	"retired_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "application_field_club_id_id_unique" UNIQUE("club_id","id"),
	CONSTRAINT "application_field_kind" CHECK ("application_field"."kind" in ('text', 'choice', 'yes_no', 'date')),
	CONSTRAINT "application_field_choices" CHECK (jsonb_typeof("application_field"."choices") = 'array')
);
--> statement-breakpoint
ALTER TABLE "application_field" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "application_field" ADD CONSTRAINT "application_field_club_id_club_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."club"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "application_field" ADD CONSTRAINT "application_field_type_fk" FOREIGN KEY ("club_id","membership_type_id") REFERENCES "public"."membership_type"("club_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "application_field_type_idx" ON "application_field" USING btree ("club_id","membership_type_id","position");--> statement-breakpoint
CREATE POLICY "club_isolation" ON "application_field" AS PERMISSIVE FOR ALL TO public USING ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid) WITH CHECK ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid);