ALTER TABLE "membership_type" ADD COLUMN "approval_mode" text DEFAULT 'manual' NOT NULL;--> statement-breakpoint
ALTER TABLE "application" ADD COLUMN "person_id" uuid;--> statement-breakpoint
ALTER TABLE "application" ADD COLUMN "approvers_notified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "application" ADD CONSTRAINT "application_person_fk" FOREIGN KEY ("club_id","person_id") REFERENCES "public"."person"("club_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membership_type" ADD CONSTRAINT "membership_type_approval_mode" CHECK ("membership_type"."approval_mode" in ('manual', 'automatic'));--> statement-breakpoint
-- Existing clubs' default administrator and membership manager roles get the new permission,
-- as seedDefaultRoles gives it to new clubs (docs/specs/approvals.md). The migrating role sees every club.
INSERT INTO "role_permission" ("club_id", "role_id", "permission")
SELECT "club_id", "id", 'membership.approve' FROM "role" WHERE "key" IN ('administrator', 'membershipManager')
ON CONFLICT DO NOTHING;
