CREATE TABLE "household" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid DEFAULT nullif(current_setting('app.club_id', true), '')::uuid NOT NULL,
	"membership_type_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "household_club_id_id_unique" UNIQUE("club_id","id")
);
--> statement-breakpoint
ALTER TABLE "household" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "household_member" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid DEFAULT nullif(current_setting('app.club_id', true), '')::uuid NOT NULL,
	"household_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"household_rule_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "household_member" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "household_rule" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid DEFAULT nullif(current_setting('app.club_id', true), '')::uuid NOT NULL,
	"membership_type_id" uuid NOT NULL,
	"name" text NOT NULL,
	"max_members" integer NOT NULL,
	"price_cents" integer NOT NULL,
	"votes" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "household_rule_type_name_unique" UNIQUE("club_id","membership_type_id","name"),
	CONSTRAINT "household_rule_club_id_id_unique" UNIQUE("club_id","id"),
	CONSTRAINT "household_rule_club_type_id_unique" UNIQUE("club_id","membership_type_id","id"),
	CONSTRAINT "household_rule_max_members" CHECK ("household_rule"."max_members" between 1 and 20),
	CONSTRAINT "household_rule_price" CHECK ("household_rule"."price_cents" >= 0)
);
--> statement-breakpoint
ALTER TABLE "household_rule" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "membership_term" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid DEFAULT nullif(current_setting('app.club_id', true), '')::uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"membership_type_id" uuid NOT NULL,
	"household_rule_id" uuid,
	"start_date" date NOT NULL,
	"end_date" date,
	"status" text NOT NULL,
	"price_cents" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "membership_term_status" CHECK ("membership_term"."status" in ('pending', 'active', 'grace', 'lapsed', 'cancelled')),
	CONSTRAINT "membership_term_price" CHECK ("membership_term"."price_cents" >= 0),
	CONSTRAINT "membership_term_dates" CHECK ("membership_term"."end_date" is null or "membership_term"."end_date" >= "membership_term"."start_date")
);
--> statement-breakpoint
ALTER TABLE "membership_term" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "household" ADD CONSTRAINT "household_club_id_club_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."club"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "household" ADD CONSTRAINT "household_type_fk" FOREIGN KEY ("club_id","membership_type_id") REFERENCES "public"."membership_type"("club_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "household_member" ADD CONSTRAINT "household_member_club_id_club_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."club"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "household_member" ADD CONSTRAINT "household_member_household_fk" FOREIGN KEY ("club_id","household_id") REFERENCES "public"."household"("club_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "household_member" ADD CONSTRAINT "household_member_person_fk" FOREIGN KEY ("club_id","person_id") REFERENCES "public"."person"("club_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "household_member" ADD CONSTRAINT "household_member_rule_fk" FOREIGN KEY ("club_id","household_rule_id") REFERENCES "public"."household_rule"("club_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "household_rule" ADD CONSTRAINT "household_rule_club_id_club_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."club"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "household_rule" ADD CONSTRAINT "household_rule_type_fk" FOREIGN KEY ("club_id","membership_type_id") REFERENCES "public"."membership_type"("club_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membership_term" ADD CONSTRAINT "membership_term_club_id_club_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."club"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membership_term" ADD CONSTRAINT "membership_term_person_fk" FOREIGN KEY ("club_id","person_id") REFERENCES "public"."person"("club_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membership_term" ADD CONSTRAINT "membership_term_type_fk" FOREIGN KEY ("club_id","membership_type_id") REFERENCES "public"."membership_type"("club_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membership_term" ADD CONSTRAINT "membership_term_rule_fk" FOREIGN KEY ("club_id","membership_type_id","household_rule_id") REFERENCES "public"."household_rule"("club_id","membership_type_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "household_member_one_household" ON "household_member" USING btree ("club_id","person_id") WHERE "household_member"."removed_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "household_member_one_primary" ON "household_member" USING btree ("household_id") WHERE "household_member"."removed_at" is null and "household_member"."household_rule_id" is null;--> statement-breakpoint
CREATE INDEX "household_member_household_id_idx" ON "household_member" USING btree ("household_id");--> statement-breakpoint
CREATE INDEX "membership_term_person_id_idx" ON "membership_term" USING btree ("person_id");--> statement-breakpoint
CREATE INDEX "membership_term_status_idx" ON "membership_term" USING btree ("club_id","status");--> statement-breakpoint
CREATE POLICY "club_isolation" ON "household" AS PERMISSIVE FOR ALL TO public USING ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid) WITH CHECK ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "club_isolation" ON "household_member" AS PERMISSIVE FOR ALL TO public USING ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid) WITH CHECK ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "club_isolation" ON "household_rule" AS PERMISSIVE FOR ALL TO public USING ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid) WITH CHECK ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "club_isolation" ON "membership_term" AS PERMISSIVE FOR ALL TO public USING ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid) WITH CHECK ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid);