# 0028. PayPal client: fetch, no PayPal package

Status: Accepted (December 29, 2026)

## Decision

The PayPal adapter (P1-06, [paypal-payments.md](../specs/paypal-payments.md)) calls PayPal's REST API with Node's built-in `fetch` and adds no package. Webhooks are verified with PayPal's postback method, `POST /v1/notifications/verify-webhook-signature`, with the event spliced in as the bytes PayPal sent. Tests use a local `node:http` server as PayPal's API, as the Stripe tests do ([0025](0025-stripe-library.md)).

## Reasons

- PayPal's own server package, `@paypal/paypal-server-sdk` 2.5.0 (MIT, published August 21, 2026), covers orders, payments, transaction search and OAuth, but not webhook verification, so the adapter would need its own HTTP calls anyway.
- That package brings five `@apimatic` packages and, through them, axios; the adapter uses seven endpoints, each one small request.
- `fetch` takes a base address, so the tests run the adapter's real requests against a local server.

## Alternatives

- **`@paypal/paypal-server-sdk`.** Typed models and OAuth handling, but no webhook verification and a larger dependency tree for seven calls. Its models were read (not installed) to check field names, since PayPal's documentation wasn't reachable.
- **Checking the signature with PayPal's certificate** (download the certificate from `PAYPAL-CERT-URL`, check it is PayPal's, verify the RSA signature over the transmission ID, time, webhook ID and CRC32 of the body). No call to PayPal per webhook, but the certificate download, chain check and cache are security code the app would own, and none of it could be checked against PayPal here.

## Consequences

- The app owns its request and response shapes; they are checked at run time and listed as unverified in the spec until a sandbox test confirms them.
- Splicing needs the body to be one JSON object, so the adapter checks the body's form (with `JSON.parse`, using nothing in it) before verification. The interface's rule for `verifyWebhook` now says it must not use the body's contents, rather than must not parse it.
- One extra call to PayPal for each webhook, which fails the webhook (and PayPal retries it) while PayPal can't be reached.

## Sources

- [npm: @paypal/paypal-server-sdk](https://www.npmjs.com/package/@paypal/paypal-server-sdk), 2.5.0 published August 21, 2026, license MIT, checked December 29, 2026 with `npm view` and `npm pack`
