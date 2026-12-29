# Square payments

Requirements: P1-06, P1-07, P1-09
Issue: #133

## The job

A payer pays for an application or a renewal on a Square payment link in the club's own Square account, and the app records the payment with Square's processing fee, its refunds and the club's payouts from Square's verified webhooks.

## Who uses it

The payer (an applicant or member, on Square's page); the treasurer (refunds and records, through screens in later issues); the administrator or treasurer (enters the Square keys on the payment settings screen, #131); Square (sends webhooks).

## Design

`src/lib/payments/square.ts` implements the `PaymentProvider` interface from [payments-core.md](payments-core.md), with `credentialFields` and `testConnection` from [payment-settings.md](payment-settings.md), and registers itself as `square` in `providers` (Part 3), so `POST /api/payments/square/webhook` takes its webhooks. It calls Square's REST API with `fetch` and no Square package ([ADR 0029](../adr/0029-square-client.md)), sending `Square-Version: 2026-12-16`. It adds no table: it reads its keys from `payments.credentials.square` and records through `recordEvent`.

- **Keys:** `accessToken` (the application's access token), `locationId` (the Square location payments go to), `webhookSignatureKey` (the signature key Square shows for the webhook subscription the club adds for the app's webhook address) and `environment` (`sandbox` or `production`), which picks `https://connect.squareupsandbox.com` or `https://connect.squareup.com`.
- **Connection test:** `testConnection` reads the location (`GET /v2/locations/<locationId>`). A 200 is `ok`; 401, 403 or 404 (a token Square refuses, one without access, or a location the account doesn't have) are `rejected`; a 5xx or no answer is `unreachable`; anything else `failed`. It moves no money and doesn't check the signature key, which each webhook checks.
- **Checkout:** `createCheckout` creates a payment link (`POST /v2/online-checkout/payment-links`) with a new idempotency key and an order at the club's location: one line item with the description, quantity 1 and the amount, and the payer, purpose type and purpose ID as order metadata (`payerPersonId`, `purposeType`, `purposeId`; a missing one is left out). Tipping is off, and the success address is the redirect address. It returns the link's `url` and its ID. Square's payment links have no cancel address, so `cancelUrl` is not sent.
- **Webhook signature:** Square signs the notification address it was given followed by the raw body with HMAC-SHA-256 under the subscription's signature key, base64 in `x-square-hmacsha256-signature`. `verifyWebhook` recomputes it over the exact bytes and compares in constant time. The notification address is the webhook address the settings screen shows, built from `club.address`; the webhook route passes it to every adapter as `context.webhookUrl`, so the interface's `verifyWebhook` gains that argument and the settings screen and the route build the address with one function. Every webhook is refused while any key is missing.
- **Payments** (Part 2): `payment.created` and `payment.updated` whose payment has status `COMPLETED` become a payment. The provider payment ID is the payment's ID. Gross is `total_money`, the fee the sum of `processing_fee[].amount_money`, `paid_at` the payment's `created_at`. If the webhook's payment has no processing fee yet, the app fetches it (`GET /v2/payments/<id>`) and fails, so Square sends the webhook again, if it still has none. The payer and purpose come from the order's metadata (`GET /v2/orders/<order_id>`); a payment without an order or without the app's metadata is recorded with purpose type `other`. Other statuses are recorded as ignored.
- **Refunds** (Part 2): `refund.created` and `refund.updated` whose refund has status `COMPLETED` become a refund against its `payment_id`, with `amount_money` as the amount and the fee Square gave back from the refund's `processing_fee` (a negative total, made positive; zero when there is none). The date is the refund's `updated_at`, or `created_at` without one. Other statuses are ignored.
- **Payouts** (Part 2): `payout.paid` becomes a payout with `amount_money` and `arrival_date` (midnight UTC of that day).
- **Refund from the app** (Part 2): `refund` reads the payment's currency (`GET /v2/payments/<id>`), then asks for a refund (`POST /v2/refunds`) of the amount; the request's idempotency key is Square's `idempotency_key` when it is at most 45 characters, otherwise a 43-character hash of it. The refund itself is recorded from its webhook.
- Every other event type is recorded as ignored.
- **Money:** Square's amounts are integers in the currency's smallest unit. Only known currency codes with two decimal places (by `Intl`) are taken, so JPY is refused, as is any amount that isn't a positive whole number of cents.

## Acceptance criteria

1. (Part 1) The adapter describes four keys: `accessToken` (letters, digits, `-` and `_`, 32 to 256 characters), `locationId` (capital letters and digits, 8 to 32), `webhookSignatureKey` (letters, digits, `-` and `_`, 16 to 128) and `environment` (`sandbox` or `production`).
2. (Part 1) `testConnection` reads the saved location from the chosen environment with the access token, and answers `ok` on 200, `rejected` on 401, 403 or 404, `unreachable` on a 5xx or no answer and `failed` otherwise.
3. (Part 1) `createCheckout` for an application or renewal sends Square a payment link with an idempotency key, an order at the saved location with one line item for the amount in cents, the currency and the description, the payer and purpose as order metadata, tipping off and the success address as the redirect, authenticated with the access token and `Square-Version`, and returns Square's address and the link's ID. A currency without two decimal places or an amount that isn't a positive whole number of cents is refused and calls nothing; so is a call while any key is missing or the environment is neither `sandbox` nor `production`.
4. (Part 1) A webhook is accepted only when `x-square-hmacsha256-signature` is the HMAC-SHA-256, under the saved signature key, of the club's webhook address followed by the exact body bytes. A signature under another key, over another body or another address, a missing header or any missing key is refused (the route answers 400), and Square is not called.
5. (Part 1) The webhook route passes every adapter the same webhook address the settings screen shows for it.
6. (Part 2) A verified `payment.updated` webhook with a completed payment is recorded as one payment with gross from `total_money`, the fee from `processing_fee`, net = gross − fee, the payer and purpose from the order's metadata, and the payment's time; a replay, or another event for the same payment, answers 200 and records nothing new.
7. (Part 2) A completed payment whose webhook has no processing fee is fetched; if the fetched one has none either, the route answers 400 and records nothing.
8. (Part 2) A completed refund is recorded against its payment with its amount, the fee Square gave back and its date; a refund that isn't completed is ignored; a refund for a payment the club hasn't recorded answers 409.
9. (Part 2) A `payout.paid` webhook is recorded once with its amount, currency and arrival date.
10. (Part 2) A refund started in the app sends Square the payment ID, the amount in the payment's currency and an idempotency key of at most 45 characters derived from the request's, and returns Square's refund ID.
11. (Part 2) A payment that isn't completed and any other event type answer 200 and are recorded as ignored.
12. (Part 3) `/admin/payments` lists Stripe and Square, each with whether it is connected and a link to its own page; `/admin/payments/square` shows Square's four keys, its webhook address and the connection test, and an unknown processor's page answers 404; all its text comes from `messages/en-US.json`, and the screen passes axe with the WCAG 2.2 AA tags on phone and desktop in light and dark themes.
13. Tests use fixtures in `src/lib/payments/fixtures/square/`, signed the way Square signs, and a local HTTP server in place of Square's API; no test calls Square.

## Screens and states

Part 3 adds Square to the payment settings screen (#131) with Square's labels, help, errors and connection test text. With two processors registered, the screen splits as [payment-settings.md](payment-settings.md) planned: `/admin/payments` lists the processors with their status and a "Set up <processor>" link, and `/admin/payments/<processor>` holds one processor's webhook address, keys and test, so each page has one primary action. Its states are the settings screen's: not connected, saving and testing, invalid keys, saved and tested. The pay buttons belong to the application and renewal screens.

## Settings

`payments.credentials` (secret, from #130) with a `square` entry: `accessToken`, `locationId`, `webhookSignatureKey` and `environment`. Default: none, so the webhook route answers 404 for Square until a `square` entry is saved, and 400 while it lacks any key.

## Out of scope

- The refund screen (#137), the pay buttons on the application and renewal screens and the page the payer returns to.
- **The P1-06 acceptance test** ("a test payment in each provider's sandbox marks the application paid") and ADR 0007's sandbox tests: they need a club's Square sandbox account, which a person must set up. Until then P1-06 is not met for Square; the tests here use fixtures only.
- Disputes (`dispute.*`), failed or sent-but-not-paid payouts (`payout.failed`, `payout.sent`), and refunds that fail after they completed: recorded as ignored. Correcting a stored row needs a reversing row, which a later issue can add with the refund screen (#137).
- OAuth for Square (connecting an account with a button instead of pasting a token), subscriptions, saved cards and in-person payments.
- A fee figure for Square anywhere in the app ([payment-settings.md](payment-settings.md)); the fee recorded is the one Square reports for each payment.

## Open questions

None blocking. Square's documentation (developer.squareup.com) and API were not reachable from the session that built this, so nothing was checked against them; see Assumptions.

## Assumptions

- **Not verified against Square:** endpoint paths, request and response fields, event names and the signature scheme come from the type definitions and webhook helper in the `square` package 47.0.0 (read, not installed), not from Square's documentation or a sandbox. In particular, unverified: that the signature is base64 HMAC-SHA-256 over the notification address followed by the body, in `x-square-hmacsha256-signature`; the wire names (`event_id`, `type`, `data.object.payment`, `data.object.refund`, `data.object.payout`, `total_money`, `processing_fee`, `amount_money`, `order_id`, `payment_id`, `arrival_date`); that `payment.updated` is sent again once the processing fee is assessed; that order metadata given to a payment link stays on the order; that a refund's `processing_fee` shows fee Square returns as a negative amount; that `GET /v2/locations/<id>` answers 404 for a location the account doesn't have; the 45-character idempotency key limit for refunds; the API version `2026-12-16` (the package's default); and the key formats in criterion 1. The install guide should tell the club to subscribe the webhook to `payment.created`, `payment.updated`, `refund.created`, `refund.updated` and `payout.paid`.
- The notification address is built from `club.address`, not taken from the request's `Host` header, so a proxy in front of MyARC can't change it; a club that changes its web address must update its Square subscription too, as it must for every processor.
- `fetch` rather than the `square` package: see [ADR 0029](../adr/0029-square-client.md).
- Square has no timestamp in its signature, so the adapter can't refuse an old webhook; a replayed one records nothing new because its event ID was handled.
- Gross and fee are in the payment's currency; a payment with a fee in another currency is refused (the route answers 400). A club that charges and settles in USD never sees one.
- A refund's amount is taken in its own currency without comparing it with the payment's, because Square refunds a payment only in the payment's currency (unverified) and `ProviderEvent` carries no refund currency. A payment, refund or payout in a currency without cents (such as JPY) is refused (the route answers 400).
- An event whose payment or refund isn't `COMPLETED` is ignored before anything else in it is read, so a failed payment missing its amounts is still answered 200.
- The payer and purpose travel as order metadata, read with one extra call per completed payment, because a payment carries its order's ID but not its metadata.
- `environment` is a key on the settings screen like the others, typed as `sandbox` or `production`, because `credentialFields` describes only text keys. The location ID and environment aren't secret, so they are marked `secret: false` and show as they are typed (never once saved); a choice of two buttons for the environment would need a field kind the interface doesn't have, and is left for a later issue (PayPal's environment key is the same).
- On the list page a connected processor's link reads "Change <processor> settings", an unconnected one's "Set up <processor>". A processor page's title is "<processor> – Payments".
- Calls time out after 20 seconds and are not retried by the app; Square retries webhooks that fail.
- "Checkout" in the glossary means lending an item; here it is only the interface's `createCheckout`. No interface text uses the word.
- No new table, so nothing new for the full data export; payments, refunds and payouts are already in it (#130).
- The tests point the adapter at a local server through `setSquareBaseUrlForTests`, a module-level override that production code never sets.
- The work comes in three pull requests to stay near 400 changed lines: Part 1 (this spec, ADR 0029, the webhook address for adapters, keys, the connection test, checkout and webhook verification; the adapter is not registered yet), Part 2 (payments, refunds, payouts and refunds from the app) and Part 3 (registration, the settings screen text and the split of the settings screen into one page per processor). Only Part 3 closes the issue.
