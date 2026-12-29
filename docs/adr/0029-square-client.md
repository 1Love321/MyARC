# 0029. Square client: fetch, no Square package

Status: Accepted (December 29, 2026)

## Decision

The Square adapter (P1-06, [square-payments.md](../specs/square-payments.md)) calls Square's REST API with Node's built-in `fetch` and adds no package. Webhook signatures are checked with `node:crypto` (HMAC-SHA-256 over the notification address and the raw body, compared with `timingSafeEqual`). Tests use a local `node:http` server as Square's API, as the Stripe and PayPal tests do ([0025](0025-stripe-library.md), [0028](0028-paypal-client.md)).

## Reasons

- Square's own package, `square` 47.0.0 (MIT, published December 14, 2026), depends on `node-fetch` 2, `form-data`, `formdata-node`, `form-data-encoder`, `readable-stream` and a whole second copy of itself (`square-legacy`, `square` 39), for the six endpoints the adapter uses.
- Its webhook helper is a few lines of HMAC; the adapter owns them with a constant-time compare (the helper compares with `===`).
- `fetch` takes a base address, so the tests run the adapter's real requests against a local server.

## Alternatives

- **`square`.** Typed requests and models, retries and errors, but the dependency tree above, including an old fetch polyfill, for six small JSON calls. Its type definitions and webhook helper were read (not installed) to check field names and the signature scheme, since Square's documentation wasn't reachable.

## Consequences

- The app owns its request and response shapes; they are checked at run time and listed as unverified in the spec until a sandbox test confirms them.
- The app pins `Square-Version: 2026-12-16`, the version `square` 47.0.0 sends; moving to a newer version is a code change with a release note.

## Sources

- [npm: square](https://www.npmjs.com/package/square), 47.0.0 published December 14, 2026, license MIT, checked December 29, 2026 with `npm view` and `npm pack`
