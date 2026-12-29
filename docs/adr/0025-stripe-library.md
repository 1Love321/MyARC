# 0025. Stripe client: stripe

Status: Accepted (December 29, 2026)

## Decision

The Stripe adapter (P1-06, [stripe-payments.md](../specs/stripe-payments.md)) uses the official **stripe** package 23.4.x (`stripe` 23.4.0, MIT), with the API version it ships (`2026-12-16.endive`). Webhook signatures are checked with its `webhooks.signature.verifyHeaderAsync`, and the tests sign fixtures with its `webhooks.generateTestHeaderString`. Tests use a local `node:http` server as Stripe's API, with no extra package.

## Reasons

- It is Stripe's own client: typed requests, events and objects, retries, idempotency keys and the webhook signature scheme, so the app doesn't reimplement any of it.
- It is maintained (23.4.0 published December 17, 2026), MIT, which is compatible with AGPL-3.0 ([0012](0012-license.md)), and has no dependencies.
- Its client accepts a host, port and protocol, so the tests run the real client, signing included, against a local server, as the S3 tests do ([0024](0024-s3-client.md)).

## Alternatives

- **fetch and a hand-written HMAC check.** No dependency, but every request, type and the signature scheme would be the app's to keep correct, with no Stripe documentation reachable to check them against.
- **stripe-mock** for tests. A Go binary run as a service; more realistic responses, but more to install in CI, and its fixed responses can't say "no balance transaction yet".

## Consequences

- One package, no transitive dependencies; it is large (all of Stripe's API), but it is server code only.
- The version passed pnpm's minimum release age check, so no exception was added to `pnpm-workspace.yaml`.
- Upgrading the package changes the pinned API version; the club's webhook endpoint should use the same version, so an upgrade needs a note in the release notes.

## Sources

- [npm: stripe](https://www.npmjs.com/package/stripe), 23.4.0 published December 17, 2026, license MIT, no dependencies, checked December 29, 2026 with `npm view`
