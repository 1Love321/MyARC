# 0023. Email libraries: nodemailer, and fetch for Brevo

Status: Accepted (December 27, 2026)

## Decision

The SMTP transport from [0005](0005-email.md) uses **nodemailer** 11.3.x (`nodemailer` 11.3.0, MIT-0). The Brevo transport calls Brevo's HTTP API with Node's built-in `fetch`, with no Brevo SDK. Tests use **smtp-server** 3.23.x (`smtp-server` 3.23.3, MIT-0, development only) as the local SMTP server.

## Reasons

- The email issue (#16) names nodemailer. It handles STARTTLS, implicit TLS, authentication and MIME multipart messages, and has no dependencies.
- Sending one transactional email to Brevo is a single `POST /v3/smtp/email`; an SDK would add dependencies for one call.
- smtp-server is from the same project as nodemailer and lets tests receive real SMTP sessions without sending real email.
- Both are maintained (releases in December 2026) and MIT-0, which is compatible with AGPL-3.0 ([0012](0012-license.md)).

## Alternatives

- **@getbrevo/brevo** (the official SDK). More code than the one request needs.
- **A hand-written SMTP fake.** No new package, but it would test our fake more than the SMTP protocol.

## Consequences

- The versions were chosen older than pnpm's minimum release age, so no exception was added to `pnpm-workspace.yaml`.

## Sources

- [npm: nodemailer](https://www.npmjs.com/package/nodemailer), 11.3.0, license MIT-0, checked December 27, 2026
- [npm: smtp-server](https://www.npmjs.com/package/smtp-server), 3.23.3, license MIT-0, checked December 27, 2026
- [npm: @getbrevo/brevo](https://www.npmjs.com/package/@getbrevo/brevo) 6.5.0, whose source shows the `https://api.brevo.com/v3` base URL, the `/smtp/email` path, the `api-key` header and the `textContent` and `htmlContent` fields
