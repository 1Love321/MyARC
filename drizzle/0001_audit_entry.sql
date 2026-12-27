CREATE TABLE "audit_entry" (
	"club_id" uuid NOT NULL,
	"seq" bigint NOT NULL,
	"actor" text NOT NULL,
	"action" text NOT NULL,
	"target_type" text NOT NULL,
	"target_id" text,
	"before" jsonb,
	"after" jsonb,
	"created_at" timestamp with time zone NOT NULL,
	"prev_hash" text NOT NULL,
	"hash" text NOT NULL,
	CONSTRAINT "audit_entry_club_id_seq_pk" PRIMARY KEY("club_id","seq")
);
--> statement-breakpoint
ALTER TABLE "audit_entry" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "audit_entry" ADD CONSTRAINT "audit_entry_club_id_club_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."club"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "club_isolation" ON "audit_entry" AS PERMISSIVE FOR ALL TO public USING ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid) WITH CHECK ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid);