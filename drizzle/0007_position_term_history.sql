-- Terms are history (P0-09): reject deleting a term, and every change except ending an open term.
CREATE FUNCTION "position_term_history"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.end_date IS NULL AND NEW.end_date IS NOT NULL
    AND (to_jsonb(NEW) - 'end_date') = (to_jsonb(OLD) - 'end_date') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'position_term keeps history: % is not allowed', TG_OP USING ERRCODE = 'insufficient_privilege';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "position_term_keep_history" BEFORE UPDATE OR DELETE ON "position_term"
  FOR EACH ROW EXECUTE FUNCTION "position_term_history"();
--> statement-breakpoint
CREATE TRIGGER "position_term_no_truncate" BEFORE TRUNCATE ON "position_term"
  FOR EACH STATEMENT EXECUTE FUNCTION "position_term_history"();
