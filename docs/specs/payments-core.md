# Payments: data model, webhooks and idempotency

Requirements: P1-07, P1-09
Issue: #130

## The job

The app records every payment, refund and payout a club's processor reports, with gross, fee and net in integer cents, from verified webhooks and exactly once, so the treasurer's records match the processor and Phase 2 can post them to the ledger.

## Who uses it

The treasurer (reads the records later, through screens built in other issues); the payment processors (send webhooks); the Stripe, Square and PayPal adapters (#132–#134) and refunds (#137), which build on this.

## Design

Four append-only tables, all with `clubIdColumn()` and `clubPolicy()`. A trigger rejects UPDATE, DELETE and TRUNCATE on each (ADR 0008: a correction is a new row, such as a refund, never an edit).

- `payment`: provider, the provider's payment ID, payer (`person`, may be empty), what was paid for (`purpose_type`, `purpose_id`), currency, `gross_cents`, `fee_cents`, `net_cents` (a check keeps net = gross − fee), `paid_at`. Unique on (club, provider, provider payment ID).
- `refund`: the payment it belongs to, the provider's refund ID, `amount_cents`, `fee_returned_cents` (fee the processor gives back), `net_cents` (= amount − fee returned, the money that leaves the clearing account), `refunded_at`. A trigger keeps the refunds of one payment from adding up to more than its gross. Unique on (club, payment, provider refund ID).
- `payout`: provider, the provider's payout ID, `amount_cents` (non-zero; negative when the processor takes money back from the bank), currency, `arrived_at`. Unique on (club, provider, provider payout ID).
- `payment_event`: one row per webhook event handled: provider, the provider's event ID, the event type and the outcome. Unique on (club, provider, provider event ID); this is what makes a replayed webhook a no-op. It holds no payload, so it holds no personal data.

For the ledger (Phase 2): each payment posts as debit the provider's clearing account (net) and processor fees (fee), credit income (gross); each refund the reverse with its own amounts; each payout debits the bank and credits the clearing account. Every number these postings need is already a column, so the ledger adds its own tables and refers to these rows without changing them.

Code reaches the tables only through `src/lib/payments` inside `withClub`. `recordEvent(tx, provider, event)` takes an event an adapter has already verified and turned into one of: payment, refund, payout or ignored. If the provider's event ID was handled before, it returns `duplicate` and writes nothing. Otherwise it stores the payment, refund or payout (doing nothing if an earlier event already stored the same provider ID), then writes the `payment_event` row last with its outcome, since that row can't be changed later. Two copies of one event arriving at once wait on the unique keys, so only one is stored; if a copy still clashes on the event key, it fails and rolls back, and the processor's retry finds it handled.

Part 2 adds the adapter interface (hosted checkout, verify and parse a webhook, refund), a test adapter, provider credentials as a secret setting, and the webhook route `POST /api/payments/<provider>/webhook`, which rate-limits by client address, limits the body size, verifies the signature on the raw bytes before parsing them, refuses anything unverified with 400 and never logs payloads or secrets.

## Acceptance criteria

1. `payment`, `refund`, `payout` and `payment_event` have a non-null `club_id` referencing `club.id` and the club policy; another club's rows can't be read.
2. Recording a payment event stores gross, fee and net in cents, the provider, the provider's ID, the payer and the purpose, and writes an audit entry.
3. Recording the same event twice (same provider and event ID) returns `duplicate` and leaves one `payment` row and one `payment_event` row; two different events for the same provider payment also leave one `payment` row.
4. UPDATE, DELETE and TRUNCATE on any of the four tables are rejected, also for the table owner.
5. A `payment` whose net isn't gross − fee, or with a gross that isn't positive or a negative fee, is rejected by the database.
6. A refund is stored against its original payment; a partial refund is accepted, and refunds adding up to more than the gross are rejected. A second event for a refund already stored (even one covering the whole gross) returns `duplicate`.
7. A refund for a payment the club hasn't recorded fails and records nothing, so the processor retries it later.
8. A payout is stored once with its amount and arrival time.
9. The four tables are in the full data export, with column headings from `messages/en-US.json`.
10. (Part 2) The adapter interface covers creating a hosted checkout, verifying and parsing a webhook and issuing a refund; a test adapter implements it in unit tests.
<<<<<<< HEAD
11. (Part 2) The webhook endpoint answers 400 to a missing or wrong signature without reading the event, 404 to an unknown provider or one the club hasn't set up, 409 to an event it can't record yet (such as a refund before its payment, so the processor retries), 413 to a body over 256 KiB and 429 past 60 requests a minute from one client address; a replayed signed webhook answers 200 and creates nothing new.
=======
11. (Part 2) The webhook endpoint answers 400 to a missing or wrong signature without reading the event, 404 to an unknown provider, 413 to a body over 256 KiB and 429 past 60 requests a minute from one client address; a replayed signed webhook answers 200 and creates nothing new.
>>>>>>> origin/main
12. (Part 2) Provider credentials are stored only as a secret setting, encrypted through `src/lib/secrets`.

## Screens and states

None. The payment list and member record screens (P1-09 "shows on the member record and in the payment list") come with the treasurer screens in later issues.

## Settings

(Part 2) `payments.credentials`: secret; per provider, the keys its adapter needs, such as a webhook signing secret. Default: none.

## Out of scope

- The Stripe, Square and PayPal adapters (#132–#134), refunds started from the app (#137), manual payments (P1-08).
- Matching each payment to the payout that carried it; that can be a new link table later without changing these.
- Ledger postings (Phase 2).

## Assumptions

- Amounts are `bigint` cents read as JavaScript numbers; zod checks they are safe integers.
- Currency is a three-letter code, default `USD`; a refund has the currency of its payment.
- `provider` is a short lowercase name (`stripe`, `square`, `paypal`, `test`) checked by format, not by a fixed list, so manual payments (P1-08) can add `zelle`, `cash` and `check` without a migration.
- The payer is optional, because a payment can arrive before the person exists (a new applicant); it must be a person in the same club.
- Refund idempotency is per payment (`provider_refund_id` is unique within its payment), as refund IDs are only meaningful with their payment.
- `payment_event` is in the export: it holds no personal data and shows which events were handled.
- The audit entry for a payment carries amounts and IDs only, no payer details.
<<<<<<< HEAD
- The client address for the rate limit is the first `x-forwarded-for` entry, as for the sign-in rate limit; a webhook that answers anything but 2xx is retried by the processor.
- No adapter is registered in this issue, so the route answers 404 until #132–#134 add theirs; the test adapter is used by unit tests only.
=======
>>>>>>> origin/main
- The rate limit is kept in memory per process, like the sign-in rate limit; providers retry refused webhooks for days.

## Open questions

None.
