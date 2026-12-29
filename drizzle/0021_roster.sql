CREATE TABLE "roster_preference" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid DEFAULT nullif(current_setting('app.club_id', true), '')::uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"hide_email" boolean DEFAULT false NOT NULL,
	"hide_phone" boolean DEFAULT false NOT NULL,
	"hide_address" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "roster_preference_club_person_unique" UNIQUE("club_id","person_id")
);
--> statement-breakpoint
ALTER TABLE "roster_preference" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "person" ADD COLUMN "phone" text;--> statement-breakpoint
ALTER TABLE "person" ADD COLUMN "address" text;--> statement-breakpoint
ALTER TABLE "roster_preference" ADD CONSTRAINT "roster_preference_club_id_club_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."club"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roster_preference" ADD CONSTRAINT "roster_preference_person_fk" FOREIGN KEY ("club_id","person_id") REFERENCES "public"."person"("club_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "person" ADD CONSTRAINT "person_phone_length" CHECK (char_length("person"."phone") <= 40);--> statement-breakpoint
ALTER TABLE "person" ADD CONSTRAINT "person_address_length" CHECK (char_length("person"."address") <= 500);--> statement-breakpoint
CREATE POLICY "club_isolation" ON "roster_preference" AS PERMISSIVE FOR ALL TO public USING ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid) WITH CHECK ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid);