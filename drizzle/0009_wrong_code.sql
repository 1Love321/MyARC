CREATE TABLE "wrong_code" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid DEFAULT nullif(current_setting('app.club_id', true), '')::uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "wrong_code" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "wrong_code" ADD CONSTRAINT "wrong_code_club_id_club_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."club"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wrong_code" ADD CONSTRAINT "wrong_code_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "wrong_code_user_id_created_at_idx" ON "wrong_code" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE POLICY "club_isolation" ON "wrong_code" AS PERMISSIVE FOR ALL TO public USING ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid) WITH CHECK ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid);