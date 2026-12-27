CREATE TABLE "club" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "club" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "club_isolation" ON "club" AS PERMISSIVE FOR ALL TO public USING ("id" = nullif(current_setting('app.club_id', true), '')::uuid) WITH CHECK ("id" = nullif(current_setting('app.club_id', true), '')::uuid);