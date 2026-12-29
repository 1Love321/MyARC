CREATE TABLE "member_record" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid DEFAULT nullif(current_setting('app.club_id', true), '')::uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"call_sign" text,
	"license_class" text,
	"license_expires_on" date,
	"arrl_member" boolean DEFAULT false NOT NULL,
	"arrl_expires_on" date,
	"fcc_refreshed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "member_record_club_person_unique" UNIQUE("club_id","person_id"),
	CONSTRAINT "member_record_club_call_sign_unique" UNIQUE("club_id","call_sign"),
	CONSTRAINT "member_record_call_sign" CHECK ("member_record"."call_sign" ~ '^[A-Z0-9/]{3,12}$'),
	CONSTRAINT "member_record_license_class" CHECK ("member_record"."license_class" in ('T', 'G', 'E', 'A', 'N', 'P')),
	CONSTRAINT "member_record_arrl_expiry" CHECK ("member_record"."arrl_member" or "member_record"."arrl_expires_on" is null)
);
--> statement-breakpoint
ALTER TABLE "member_record" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "member_record" ADD CONSTRAINT "member_record_club_id_club_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."club"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_record" ADD CONSTRAINT "member_record_person_fk" FOREIGN KEY ("club_id","person_id") REFERENCES "public"."person"("club_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "club_isolation" ON "member_record" AS PERMISSIVE FOR ALL TO public USING ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid) WITH CHECK ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid);