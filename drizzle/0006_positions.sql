CREATE TABLE "position" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid DEFAULT nullif(current_setting('app.club_id', true), '')::uuid NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "position_club_id_name_unique" UNIQUE("club_id","name"),
	CONSTRAINT "position_club_id_id_unique" UNIQUE("club_id","id")
);
--> statement-breakpoint
ALTER TABLE "position" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "position_term" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid DEFAULT nullif(current_setting('app.club_id', true), '')::uuid NOT NULL,
	"position_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "position_term_dates" CHECK ("position_term"."end_date" is null or "position_term"."end_date" >= "position_term"."start_date")
);
--> statement-breakpoint
ALTER TABLE "position_term" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "position" ADD CONSTRAINT "position_club_id_club_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."club"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "position_term" ADD CONSTRAINT "position_term_club_id_club_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."club"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "position_term" ADD CONSTRAINT "position_term_position_fk" FOREIGN KEY ("club_id","position_id") REFERENCES "public"."position"("club_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "position_term" ADD CONSTRAINT "position_term_person_fk" FOREIGN KEY ("club_id","person_id") REFERENCES "public"."person"("club_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "position_term_one_open" ON "position_term" USING btree ("position_id") WHERE "position_term"."end_date" is null;--> statement-breakpoint
CREATE INDEX "position_term_person_id_idx" ON "position_term" USING btree ("person_id");--> statement-breakpoint
ALTER TABLE "role_grant" ADD CONSTRAINT "role_grant_position_fk" FOREIGN KEY ("club_id","position_id") REFERENCES "public"."position"("club_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "club_isolation" ON "position" AS PERMISSIVE FOR ALL TO public USING ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid) WITH CHECK ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "club_isolation" ON "position_term" AS PERMISSIVE FOR ALL TO public USING ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid) WITH CHECK ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid);