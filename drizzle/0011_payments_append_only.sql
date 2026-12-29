-- Payments, refunds, payouts and handled webhook events are append-only (P1-07, ADR 0008):
-- reject every change and removal, also for the table owner. A correction is a new row.
CREATE FUNCTION "payments_append_only"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP USING ERRCODE = 'insufficient_privilege';
END;
$$;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['payment', 'refund', 'payout', 'payment_event'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION "payments_append_only"()', t || '_no_change', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION "payments_append_only"()', t || '_no_truncate', t);
  END LOOP;
END;
$$;
--> statement-breakpoint
-- Refunds of one payment never add up to more than its gross (P1-09). The payment row is
-- locked so two refunds arriving at once are checked one after the other. A refund already
-- stored is let through, so the insert's ON CONFLICT DO NOTHING treats it as a duplicate.
CREATE FUNCTION "refund_within_gross"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE gross bigint;
DECLARE refunded bigint;
BEGIN
  SELECT gross_cents INTO gross FROM payment WHERE club_id = NEW.club_id AND id = NEW.payment_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM refund WHERE club_id = NEW.club_id AND payment_id = NEW.payment_id
      AND provider_refund_id = NEW.provider_refund_id) THEN
    RETURN NEW;
  END IF;
  SELECT coalesce(sum(amount_cents), 0) INTO refunded FROM refund WHERE club_id = NEW.club_id AND payment_id = NEW.payment_id;
  IF gross IS NOT NULL AND refunded + NEW.amount_cents > gross THEN
    RAISE EXCEPTION 'refunds of payment % would exceed its gross', NEW.payment_id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "refund_within_gross" BEFORE INSERT ON "refund" FOR EACH ROW EXECUTE FUNCTION "refund_within_gross"();
