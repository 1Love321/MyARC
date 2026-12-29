# PayPal payments

Requirements: P1-06, P1-07, P1-09
Issue: #134

## The job

A payer pays for an application or a renewal on PayPal's hosted checkout in the club's own PayPal business account, and the app captures the payment and records it with PayPal's fee, its refunds and the club's transfers to the bank, from PayPal's verified webhooks and PayPal's transaction report.

## Who uses it

The payer (an applicant or member, on PayPal's page); the treasurer (refunds and records, through screens in later issues); the administrator or treasurer (enters the PayPal keys on the payment settings screen, #131); PayPal (sends webhooks).

## Design

`src/lib/payments/paypal.ts` implements the `PaymentProvider` interface from [payments-core.md](payments-core.md), with `credentialFields` and `testConnection` from [payment-settings.md](payment-settings.md), and registers itself as `paypal` in `providers`, so `POST /api/payments/paypal/webhook` takes its webhooks. It calls PayPal's REST API with `fetch` and no PayPal package ([ADR 0028](../adr/0028-paypal-client.md)). It adds no table: it reads its keys from `payments.credentials.paypal` and records through `recordEvent`.

- **Keys:** `clientId` and `clientSecret` of the club's REST app, `webhookId` (the ID PayPal gives the webhook endpoint the club adds for the app's webhook address) and `environment` (`sandbox` or `live`), which picks `https://api-m.sandbox.paypal.com` or `https://api-m.paypal.com`. `environment` is a field with choices: the settings screen offers "The club's PayPal account (real payments)" and "PayPal sandbox (test payments only)" under "Payments go to", and always shows the saved one, since it is a setting rather than a secret and a club must be able to see whether it takes real money.
- **Access token:** every call uses an OAuth access token from `POST /v1/oauth2/token` (client credentials, HTTP Basic with the client ID and secret). The token is kept in memory per environment and key pair until a minute before it expires, and dropped as soon as PayPal answers 401 to it.
- **Connection test:** `testConnection` asks for an access token. PayPal refusing the keys (401) means `rejected`; no answer or a 5xx means `unreachable`; anything else `failed`. It moves no money and doesn't check the webhook ID, which each webhook checks.
- **Checkout:** `createCheckout` creates an order (`POST /v2/checkout/orders`) with intent `CAPTURE`, one purchase unit with the amount, currency and description, and PayPal as the payment source with the return and cancel addresses, `PAY_NOW` and no shipping. The payer, purpose type and purpose ID travel in the purchase unit's `custom_id` as `payer|purposeType|purposeId` (empty for none), which PayPal copies to the capture. It returns the order's `payer-action` link (or, if PayPal sends none, its `approve` link) and the order ID. A description over 127 characters is cut to 127, the most PayPal keeps. The payer ID and purpose type can't contain `|`.
- **Webhook signature:** `verifyWebhook` follows PayPal's postback method: it sends the five `PAYPAL-*` transmission headers, the club's webhook ID and the event to `POST /v1/notifications/verify-webhook-signature` and accepts the webhook only when PayPal answers `SUCCESS`. The event is spliced into that request as the exact bytes PayPal sent, not parsed and re-serialized, so the check is over what arrived. It first checks that the body is one JSON object, so the splice can't add keys of its own to the request (such as another webhook ID). It refuses every webhook while any key is missing or a header is absent. Checking the body's form is the only use of the body before PayPal verifies it; the interface's rule for `verifyWebhook` says it must not use the body's contents. A failure to get an access token, a 401 or a 429 fails the check (500) rather than refusing the webhook, since the fault is not the webhook's.
- **Capture:** `CHECKOUT.ORDER.APPROVED` (Part 2) makes the app capture the order (`POST /v2/checkout/orders/<id>/capture`, with `PayPal-Request-Id` set from the order ID so a repeated webhook captures once); the event itself is recorded as ignored. PayPal declining the capture with a 422, as it does for an order already captured, is not an error, since sending the webhook again would not change the answer; any other failure fails the webhook so PayPal sends it again.
- **Payments** (Part 2): `PAYMENT.CAPTURE.COMPLETED` with status `COMPLETED` becomes a payment. The provider payment ID is the capture ID, since refunds belong to the capture. Gross, fee and currency are the capture's `seller_receivable_breakdown` `gross_amount` and `paypal_fee` (a fee of zero if the breakdown has none); if the webhook's capture lacks the breakdown, the app fetches the capture (`GET /v2/payments/captures/<id>`), and fails, so PayPal sends the webhook again, if it still lacks it. `paid_at` is the capture's `create_time`.
- **Refunds** (Part 2): `PAYMENT.CAPTURE.REFUNDED` carries the refund. With status `COMPLETED` it becomes a refund against the capture its `up` link names: the amount is `seller_payable_breakdown.gross_amount` (or the refund's `amount`), the fee given back is `seller_payable_breakdown.paypal_fee` (zero if absent), the date its `create_time`. Other statuses are ignored.
- **Refund from the app** (Part 2): `refund` reads the capture's currency (`GET /v2/payments/captures/<id>`), then asks for a refund of the amount (`POST /v2/payments/captures/<id>/refund`) with the request's idempotency key as `PayPal-Request-Id`; the refund itself is recorded from its webhook.
- **Payouts** (Part 3): see "Payouts" below; PayPal sends no webhook when money moves to the bank.
- Every other event type is recorded as ignored.
- **Money:** amounts are PayPal decimal strings such as `"30.00"`. Only known currency codes with two decimal places (by `Intl`) are taken; HUF, JPY and TWD, which PayPal treats as having none, are refused, as are codes with three decimal places and any amount that isn't a positive whole number of cents.

### Payouts (Part 3)

A transfer from the club's PayPal balance to its bank is not a webhook event, so a background job reads PayPal's transaction report instead.

- `listPayPalPayouts(credentials, from, to)` in `paypal.ts` reads `GET /v1/reporting/transactions` with `start_date`, `end_date`, `fields=transaction_info` and 500 a page, every page up to 50. It keeps the transactions with event code `T0400`, `T0401` or `T0403` (withdrawals from the balance) and status `S` (completed), and returns each as a payout event: money leaving the balance (a negative amount in the report) as a positive payout and money coming back as a negative one, the currency, `transaction_initiation_date` as the arrival date, and the transaction ID as the payout ID and, as `transaction:<ID>`, the event ID. A transfer seen again by a later run records nothing new. A transaction that can't be read (no ID or date, or an amount not in cents) is skipped and counted, so it doesn't hold up the others; the job logs how many it skipped, with no transaction details.
- The job `payments.paypal-payouts` (`src/worker/jobs/paypal-payouts.ts`) runs daily at 05:15 in the club's time zone for the install's first club, as the FCC import does. It does nothing until every PayPal key is saved. Otherwise it reads the last seven days, then records each payout through `recordEvent` in the job's transaction. A failure to read the report fails the job, which is retried three times, 15 minutes apart with backoff and 30 minutes allowed for each try, and records nothing.
- The job status page names it "Read PayPal payouts".

## Acceptance criteria

1. (Part 1) The adapter describes four keys: `clientId` and `clientSecret` (letters, digits, `-` and `_`, 16 to 128 characters), `webhookId` (capital letters and digits, 8 to 40) and `environment` (`sandbox` or `live`).
2. (Part 1) `testConnection` asks the chosen environment for a token with the client ID and secret, and answers `ok` when it gets one, `rejected` on 401, `unreachable` on a 5xx or no answer and `failed` otherwise.
3. (Part 1) `createCheckout` for an application or renewal sends a `CAPTURE` order with the amount as a decimal string, the currency, the description, the return addresses and the payer and purpose in `custom_id`, authenticated with an access token that later calls reuse until PayPal refuses it, and returns PayPal's `payer-action` address and the order ID. A currency without two decimal places, an amount that isn't a positive whole number of cents, a payer or purpose type containing `|`, or a `custom_id` over 127 characters is refused and calls nothing; so is a call while any key is missing or the environment is neither `sandbox` nor `live`.
4. (Part 1) A webhook is accepted only when PayPal's verification answers `SUCCESS` for the request's transmission headers, the club's webhook ID and the exact body bytes. `FAILURE`, a missing header, a missing key, or a body that isn't a single JSON object is refused (the route answers 400); for a missing header, a missing key or a body that isn't an object PayPal is not called. PayPal refusing the verification request with a 4xx other than 401 or 429 is a refusal too. A 401, a 429, a 5xx, a failure to get an access token, or no answer fails the check so the route answers 500 and PayPal sends the webhook again.
5. (Part 2) A `CHECKOUT.ORDER.APPROVED` webhook captures the order once, with `PayPal-Request-Id` derived from the order ID, and is recorded as ignored; a 422 (such as an order already captured) is not an error, and any other failure answers 400 and records nothing.
6. (Part 2) A verified `PAYMENT.CAPTURE.COMPLETED` webhook is recorded as one payment with gross, fee and currency from the capture's breakdown, net = gross − fee, the payer and purpose from `custom_id`, and the capture's time; a replay answers 200 and records nothing new. A capture without a breakdown is fetched; if the fetched one has none either, the route answers 400 and records nothing.
7. (Part 2) A completed refund is recorded against its capture with its amount, the fee PayPal gave back and its date; a refund that isn't completed is ignored; a refund for a capture the club hasn't recorded answers 409.
8. (Part 2) A refund started in the app sends PayPal the amount in the capture's currency with the idempotency key as `PayPal-Request-Id`, and returns PayPal's refund ID.
9. (Part 2) A capture that isn't completed and any other event type answer 200 and are recorded as ignored.
10. (Part 3) The `payments.paypal-payouts` job records each completed transfer to the bank in the last seven days of PayPal's transaction report once, as a payout with its amount (negative for money coming back from the bank), currency and date, reading every page up to 50 and skipping a transaction it can't read; it calls nothing until every PayPal key is saved, records nothing when the report can't be read (the job fails and is retried), and is scheduled daily at 05:15 in the club's time zone.
11. Tests use fixtures in `src/lib/payments/fixtures/paypal/` and a local HTTP server in place of PayPal's API; no test calls PayPal.

## Screens and states

None. The keys are entered on the payment settings screen (#131), which lists every registered adapter's `credentialFields`; the pay buttons belong to the application and renewal screens.

## Settings

`payments.credentials` (secret, from #130) with a `paypal` entry: `clientId`, `clientSecret`, `webhookId` and `environment`. Default: none, so the webhook route answers 404 for PayPal until a `paypal` entry is saved, and 400 while it lacks any key.

## Out of scope

- The settings screen (#131), the refund screen (#137), the pay buttons on the application and renewal screens and the page the payer returns to.
- **The P1-06 acceptance test** ("a test payment in each provider's sandbox marks the application paid") and ADR 0007's sandbox tests: they need a club's PayPal sandbox account, which a person must set up. Until then P1-06 is not met for PayPal; the tests here use fixtures only.
- Disputes and chargebacks (`PAYMENT.CAPTURE.REVERSED`, `CUSTOMER.DISPUTE.*`), denied captures and refunds that fail after they completed: recorded as ignored. Correcting a stored row needs a reversing row, which a later issue can add with the refund screen (#137).
- Pay Later, Venmo, saved payment methods and subscriptions: each payment is a one-off order paid with PayPal.
- A fee figure for PayPal anywhere in the app ([ADR 0027](../adr/0027-paypal-fee-guidance.md)); the fee recorded is the one PayPal reports for each capture.

## Open questions

None blocking. PayPal's documentation (developer.paypal.com) and API were not reachable from the session that built this, so nothing was checked against them; see Assumptions.

## Assumptions

- **Not verified against PayPal:** endpoint paths, request and response fields and event names come from the request and response models in `@paypal/paypal-server-sdk` 2.5.0 (read, not installed) and from memory of PayPal's REST documentation, not from PayPal's documentation or a sandbox. In particular, unverified: the verification endpoint `POST /v1/notifications/verify-webhook-signature`, its fields (`auth_algo`, `cert_url`, `transmission_id`, `transmission_sig`, `transmission_time`, `webhook_id`, `webhook_event`) and its answer `verification_status` `SUCCESS` or `FAILURE`; that PayPal checks the event as sent rather than a re-serialized copy; the `PAYPAL-TRANSMISSION-ID`, `PAYPAL-TRANSMISSION-TIME`, `PAYPAL-TRANSMISSION-SIG`, `PAYPAL-CERT-URL` and `PAYPAL-AUTH-ALGO` header names; that the order's approval link is `rel` `payer-action` when PayPal is the payment source; that the capture in `PAYMENT.CAPTURE.COMPLETED` carries `custom_id` and `seller_receivable_breakdown`; that the resource of `PAYMENT.CAPTURE.REFUNDED` is the refund and its `up` link names the capture; that a capture already done answers 422 with `ORDER_ALREADY_CAPTURED`; the key formats in criterion 1; and that no webhook reports a transfer to the bank. The install guide should tell the club to subscribe the webhook to `CHECKOUT.ORDER.APPROVED`, `PAYMENT.CAPTURE.COMPLETED` and `PAYMENT.CAPTURE.REFUNDED`.
- The app captures from the webhook, not from the page the payer returns to, so it needs nothing from that page and the payment is captured even if the payer closes the window after approving. The return page (a later issue) should say the payment is being confirmed.
- Postback verification rather than checking the signature with PayPal's certificate: it costs one call to PayPal per webhook, but needs no certificate download, chain check or cache, which can't be tested against PayPal from here.
- `custom_id` holds the payer and purpose because it is the one field of the order that PayPal copies to the capture; at 127 characters it fits a person UUID, a purpose type and a UUID purpose ID. A capture without the app's `custom_id` (such as a payment made from a PayPal button the club built itself) is still recorded, with purpose type `other`.
- Gross and fee are in the capture's currency. A capture whose fee is in another currency than its gross is refused (the route answers 400), because gross, fee and net must share one; a club that charges and holds USD never sees one.
- The adapter doesn't check `PAYPAL-TRANSMISSION-TIME` itself, unlike Stripe's five-minute window: PayPal's verification gets it, and a replayed webhook records nothing new because its event ID was handled.
- The connection timeout counts as unreachable like a refused connection; only the refused connection is tested, since a test that waits 20 seconds isn't worth its time.
- `credentialFields` gains optional `choices`: a field with choices is a setting, not a secret, so `readPaymentSettings` returns its saved value and the screen shows it in a `Select`. Only PayPal's `environment` uses it. The webhook ID stays a write-only key like the others, though it isn't secret, to keep this change small.
- With PayPal registered the payment settings screen shows two processors, so each copy button is named after its processor ("Copy PayPal webhook address") and PayPal says where its webhook address goes (Apps & Credentials on PayPal's developer site). The local-address warning still repeats in each section and each section keeps its own primary save button, as the screen (#131) was built; a later screen issue can revisit both.
- Calls time out after 20 seconds and are not retried by the app; PayPal retries webhooks that fail.
- "Checkout" in the glossary means lending an item; here it is only PayPal's hosted checkout and the interface's `createCheckout`. No interface text uses the word.
- A refund's amount is taken as being in its capture's currency; the refund event carries no currency to compare, and PayPal refunds a capture in the currency it was paid in (not verified).
- An approval whose order intent isn't `CAPTURE` is recorded as ignored without a capture; the app only creates `CAPTURE` orders.
- A capture PayPal declines (a 422 other than already captured) leaves the order uncaptured, and nothing tells the payer; the return page (a later issue) can check the order. Not verified: which declines PayPal answers with 422.
- The adapter's webhook tests are in `paypal-webhook.test.ts`, apart from the tests that need no database in `paypal.test.ts`.
- No new table, so nothing new for the full data export; payments, refunds and payouts are already in it (#130).
- The tests point the adapter at a local server through `setPayPalBaseUrlForTests`, a module-level override that production code never sets.
- **Payouts, not verified:** the transaction report's event codes for a transfer to the bank (`T0400`, `T0401`, `T0403`), its status `S`, its `+0000` time format, the minus sign on money leaving the balance, and that the club's REST app may read the report (PayPal may require turning on Transaction Search for the app). A transfer that PayPal reverses later stays recorded; a reversing payout row is for a later issue.
- The worker runs under plain Node, and `record.ts` now loads the application-routing code (#187) only when a payment for an application is recorded. That code imports through the `@/` alias, which plain Node can't resolve, so loading it at start would stop the worker. Payouts never need it.
- Seven days back covers missed runs and PayPal's delay before a transaction shows in the report (not verified: up to three hours). Only the install's first club is scheduled, as for the FCC import, since an install serves one club.
- The work comes in three pull requests to stay near 400 changed lines: Part 1 (this spec, ADR 0028, keys, the connection test, checkout and webhook verification; the adapter is not registered yet), Part 2 (capture, payments, refunds, refunds from the app and registration) and Part 3 (payouts). Only Part 3 closes the issue.
