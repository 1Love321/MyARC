-- An application's status history and messages are append-only (docs/specs/applications.md):
-- reject every change and removal, also for the table owner.
CREATE FUNCTION "application_event_append_only"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP USING ERRCODE = 'insufficient_privilege';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "application_event_no_change" BEFORE UPDATE OR DELETE ON "application_event" FOR EACH ROW EXECUTE FUNCTION "application_event_append_only"();
--> statement-breakpoint
CREATE TRIGGER "application_event_no_truncate" BEFORE TRUNCATE ON "application_event" FOR EACH STATEMENT EXECUTE FUNCTION "application_event_append_only"();
