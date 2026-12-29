CREATE TABLE "renewal_notice" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid DEFAULT nullif(current_setting('app.club_id', true), '')::uuid NOT NULL,
	"membership_term_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"days_before" integer,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "renewal_notice_once" UNIQUE NULLS NOT DISTINCT("club_id","membership_term_id","kind","days_before"),
	CONSTRAINT "renewal_notice_kind" CHECK ("renewal_notice"."kind" in ('reminder', 'lapse')),
	CONSTRAINT "renewal_notice_days" CHECK (("renewal_notice"."kind" = 'reminder' and "renewal_notice"."days_before" is not null and "renewal_notice"."days_before" between 1 and 365) or ("renewal_notice"."kind" = 'lapse' and "renewal_notice"."days_before" is null))
);
--> statement-breakpoint
ALTER TABLE "renewal_notice" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "renewal_notice" ADD CONSTRAINT "renewal_notice_club_id_club_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."club"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membership_term" ADD CONSTRAINT "membership_term_club_id_id_unique" UNIQUE("club_id","id");--> statement-breakpoint
ALTER TABLE "renewal_notice" ADD CONSTRAINT "renewal_notice_term_fk" FOREIGN KEY ("club_id","membership_term_id") REFERENCES "public"."membership_term"("club_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "club_isolation" ON "renewal_notice" AS PERMISSIVE FOR ALL TO public USING ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid) WITH CHECK ("club_id" = nullif(current_setting('app.club_id', true), '')::uuid);