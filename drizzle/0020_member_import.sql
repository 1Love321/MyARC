CREATE TABLE "import_mapping" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid DEFAULT nullif(current_setting('app.club_id', true), '')::uuid NOT NULL,
	"name" text NOT NULL,
	"mapping" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "import_mapping_club_name_unique" UNIQUE("club_id","name"),
	CONSTRAINT "import_mapping_mapping" CHECK (jsonb_typeof("import_mapping"."mapping") = 'object')
);
--> statement-breakpoint
ALTER TABLE "import_mapping" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "member_import" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid DEFAULT nullif(current_setting('app.club_id', true), '')::uuid NOT NULL,
	"file_name" text NOT NULL,
	"header" jsonb NOT NULL,
	"rows" jsonb NOT NULL,
	"mapping" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"counts" jsonb,
	"problems" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "member_import_status" CHECK ("member_import"."status" in ('draft', 'queued', 'done', 'failed')),
	CONSTRAINT "member_import_rows" CHECK (jsonb_typeof("member_import"."header") = 'array' and jsonb_typeof("member_import"."rows") = 'array')
);
--> statement-breakpoint
ALTER TABLE "member_import" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "import_mapping" ADD CONSTRAINT "import_mapping_club_id_club_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."club"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_import" ADD CONSTRAINT "member_import_club_id_club_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."club"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_import" ADD CONSTRAINT "member_import_created_by_fk" FOREIGN KEY ("club_id","created_by") REFERENCES "public"."person"("club_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "member_import_created_idx" ON "member_import" USING btree ("club_id","created_at");--> statement-breakpoint
CREATE POLICY "club_isolation" ON "import_mapping" AS PERMISSIVE FOR ALL TO public USING ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid) WITH CHECK ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "club_isolation" ON "member_import" AS PERMISSIVE FOR ALL TO public USING ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid) WITH CHECK ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid);