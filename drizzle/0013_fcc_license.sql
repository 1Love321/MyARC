CREATE TABLE "fcc_license" (
	"call_sign" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"license_class" text,
	"status" text NOT NULL,
	"granted_on" date,
	"expires_on" date,
	"cancelled_on" date,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "fcc_license" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "shared_public_read" ON "fcc_license" AS PERMISSIVE FOR SELECT TO public USING (true);--> statement-breakpoint
CREATE POLICY "fcc_import_write" ON "fcc_license" AS PERMISSIVE FOR ALL TO public USING (current_setting('app.fcc_import', true) = 'on') WITH CHECK (current_setting('app.fcc_import', true) = 'on');