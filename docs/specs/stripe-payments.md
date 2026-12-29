# Stripe payments

Requirements: P1-06, P1-07, P1-09
Issue: #132

## The job

A payer pays for an application or a renewal on Stripe Checkout in the club's own Stripe account, and the app records the payment with Stripe's fee, its refunds and the club's payouts from Stripe's verified webhooks.

## Who uses it

The payer (an applicant or member, on Stripe's page); the treasurer (refunds and records, through screens in later issues); the administrator (enters the Stripe keys, on the settings screen in #131); Stripe (sends webhooks).

## Design

`src/lib/payments/stripe.ts` implements the `PaymentProvider` interface from [payments-core.md](payments-core.md) with the official `stripe` package ([ADR 0025](../adr/0025-stripe-library.md)) and registers itself as `stripe` in `providers`, so `POST /api/payments/stripe/webhook` takes its webhooks. It adds no table and no setting: it reads its keys from `payments.credentials.stripe` and records through `recordEvent`.

- **Checkout:** `createCheckout` creates a Checkout session in `payment` mode with one line item (the amount, currency and description), the success and cancel addresses, and `payerPersonId`, `purposeType` and `purposeId` as metadata on the session and its payment intent.
- **Webhook signature:** `verifyWebhook` checks the `Stripe-Signature` header over the raw bytes with the package's `webhooks.signature.verifyHeaderAsync`, which also refuses a timestamp more than five minutes old (the package default). It does not parse the body. It refuses every webhook unless both keys are saved, since without the secret key a payment or refund couldn't be read.
- **Payments:** `checkout.session.completed` and `checkout.session.async_payment_succeeded` with `payment_status` `paid` become a payment. The provider payment ID is the payment intent's ID. The app then fetches the payment intent with `latest_charge.balance_transaction` expanded: gross, fee, currency and `paid_at` are the balance transaction's `amount`, `fee`, `currency` and `created`, so all three amounts are in the currency the money settled in, even if the payer paid in another. Until the balance transaction exists, parsing fails and Stripe sends the webhook again.
- **Refunds:** `refund.created` and `refund.updated` with status `succeeded` become a refund against the payment with the refund's payment intent, whether the refund was started in the app or in Stripe's dashboard. The app fetches the refund with its balance transaction: the amount is the money it took out, and a negative fee is fee Stripe gave back. Until the balance transaction exists, parsing fails and Stripe sends the webhook again, because a stored refund can't be corrected. Other refund statuses are ignored, so a pending refund is recorded by the later event that says it succeeded.
- **Payouts:** `payout.paid` becomes a payout with its amount and `arrival_date`.
- **Refund from the app:** `refund` asks Stripe for a refund of the payment intent for the amount, with the request's idempotency key as Stripe's `Idempotency-Key`; the refund itself is recorded from its webhook.
- Every other event type is recorded as ignored.

## Acceptance criteria

1. `createCheckout` for an application or renewal sends Stripe a `payment`-mode Checkout session with the amount in cents, the lowercase currency, the description, the return addresses and the payer and purpose as metadata, authenticated with the club's secret key, and returns Stripe's address and session ID. Without a secret key it fails and calls nothing.
2. A `checkout.session.completed` webhook signed with the club's webhook secret is recorded as one payment with gross, fee, currency and date from the balance transaction, net = gross − fee, the payer and the purpose; a replay answers 200 and records nothing new.
3. A webhook with a wrong secret, a signature over a different body, a timestamp over five minutes old or no signature answers 400, as does any webhook while the club has saved only one of the two keys; the app calls Stripe for nothing.
4. A paid session (also one paid later, `checkout.session.async_payment_succeeded`) is recorded in the currency its balance transaction settled in. A paid session whose balance transaction doesn't exist yet answers 400 and records nothing, not even the event; the same webhook sent again later records the payment.
5. A session that isn't paid or isn't in `payment` mode, and an event type the adapter doesn't use, answer 200 and are recorded as ignored.
6. A succeeded refund made in Stripe is recorded against the original payment with its amount, the fee given back and the date; a pending refund is not recorded until an event says it succeeded, and later events for the same refund record nothing new. A refund whose balance transaction doesn't exist yet answers 400 and records nothing.
7. A refund started in the app sends Stripe the payment intent, the amount and the idempotency key, and is recorded against the payment from its webhook.
8. A refund webhook for a payment the club hasn't recorded answers 409.
9. A `payout.paid` webhook is recorded once with its amount, currency and arrival date.
10. Tests use signed fixtures in `src/lib/payments/fixtures/stripe/`, signed with the package's `generateTestHeaderString`, and a local HTTP server in place of Stripe's API; no test calls Stripe.

## Screens and states

None. The administrator enters the keys on the payment settings screen (#131); the checkout button belongs to the application and renewal screens.

## Settings

`payments.credentials` (secret, from #130) with a `stripe` entry: `secretKey` (a secret or restricted key, `sk_…` or `rk_…`) and `webhookSecret` (`whsec_…`). Default: none, so the webhook route answers 404 for Stripe until a `stripe` entry is saved, and 400 while it lacks either key.

## Out of scope

- Square and PayPal (#133, #134), the settings screen (#131), the refund screen (#137), the checkout buttons on the application and renewal screens.
- **The P1-06 acceptance test** ("a test payment in each provider's sandbox marks the application paid") and ADR 0007's sandbox tests: they need a club's Stripe sandbox account, which a person must set up, and marking the application paid belongs to the application payment flow. Until then P1-06 is not met for Stripe; the tests here use signed fixtures only.
- `refund.failed`, and a refund whose status turns `failed` or `canceled` after it succeeded: recorded as ignored, so a refund stored as succeeded stays. Correcting it needs a reversing row, which a later issue can add with the refund screen (#137).
- Disputes and chargebacks, failed or cancelled payouts (`payout.failed`, `payout.canceled`): recorded as ignored. A payout that fails after it was paid needs a reversing payout row, which a later issue can add.
- Subscriptions and saved cards: each payment is a one-off Checkout session.

## Open questions

None blocking. Stripe's documentation (docs.stripe.com) and API were not reachable from the session that built this, so nothing was checked against them; see Assumptions.

## Assumptions

- **Not verified against Stripe:** event names, field names and shapes come from the type definitions in `stripe` 23.4.0 (API version `2026-12-16.endive`), not from Stripe's documentation or a sandbox. In particular: that `refund.created` and `refund.updated` are sent for refunds made in the dashboard as well as through the API; that a refund's balance transaction shows fee Stripe returns as a negative `fee` (Stripe's types only say the fee is "a positive integer when assessed"); that the charge's balance transaction exists when `checkout.session.completed` arrives for a card payment; and that the shape of the payload follows the API version chosen on the club's webhook endpoint in Stripe. The install guide should tell the club to create the endpoint with the package's API version and these event types: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `refund.created`, `refund.updated`, `payout.paid`.
- Amounts come from the balance transaction, not the session's `amount_total`, so gross, fee and net share one currency, the one Stripe settled in; for a club that charges and settles in USD they are the same. A refund's amount is likewise its balance transaction's, in the payment's settlement currency.
- The provider payment ID is the payment intent's ID (`pi_…`), not the session's, because refunds name the payment intent.
- The purpose and payer travel in Stripe metadata as strings; an empty string means none. A paid session without the app's metadata (such as a Stripe payment link the club made itself) is still recorded, with purpose type `other`.
- A refund of a payment the app never recorded keeps answering 409, and Stripe keeps retrying it for as long as Stripe retries (not verified: about three days).
- A replayed webhook fetches the payment intent or refund from Stripe again before `recordEvent` finds it a duplicate, because the adapter interface parses before recording. That costs one API call per replay and keeps the adapter free of database work.
- The client retries network failures twice (the package's `maxNetworkRetries`), with a 20-second timeout, and sends no telemetry.
- "Checkout" in the glossary means lending an item; here it is only Stripe's product name, Stripe Checkout, and the interface's `createCheckout`. No interface text uses the word.
- No new table, so nothing new for the full data export; payments, refunds and payouts are already in it (#130).
- The tests point the client at a local server through `setStripeEndpointForTests`, a module-level override that production code never sets.
