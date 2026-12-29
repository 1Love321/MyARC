CREATE TABLE "membership_type" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid DEFAULT nullif(current_setting('app.club_id', true), '')::uuid NOT NULL,
	"name" text NOT NULL,
	"price_cents" integer NOT NULL,
	"term_months" integer,
	"renewal_model" text NOT NULL,
	"proration" text DEFAULT 'none' NOT NULL,
	"votes" boolean NOT NULL,
	"eligibility_notes" text DEFAULT '' NOT NULL,
	"household_allowed" boolean DEFAULT false NOT NULL,
	"retired_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "membership_type_club_id_name_unique" UNIQUE("club_id","name"),
	CONSTRAINT "membership_type_club_id_id_unique" UNIQUE("club_id","id"),
	CONSTRAINT "membership_type_price" CHECK ("membership_type"."price_cents" >= 0),
	CONSTRAINT "membership_type_term_months" CHECK ("membership_type"."term_months" is null or "membership_type"."term_months" between 1 and 120),
	CONSTRAINT "membership_type_renewal_model" CHECK ("membership_type"."renewal_model" in ('calendar_year', 'fiscal_year', 'anniversary')),
	CONSTRAINT "membership_type_proration" CHECK ("membership_type"."proration" in ('none', 'monthly')),
	CONSTRAINT "membership_type_whole_years" CHECK ("membership_type"."renewal_model" = 'anniversary' or "membership_type"."term_months" is null or "membership_type"."term_months" % 12 = 0),
	CONSTRAINT "membership_type_anniversary_not_prorated" CHECK ("membership_type"."renewal_model" <> 'anniversary' or "membership_type"."proration" = 'none')
);
--> statement-breakpoint
ALTER TABLE "membership_type" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "membership_type" ADD CONSTRAINT "membership_type_club_id_club_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."club"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "club_isolation" ON "membership_type" AS PERMISSIVE FOR ALL TO public USING ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid) WITH CHECK ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid);