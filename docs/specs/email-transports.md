# Email transports: SMTP and Brevo

Requirements: P0-13 (the transports; the test button comes with the admin area)
Issue: #16

## The job

Let server code send a club's system email through the transport the club chose, SMTP relay or Brevo, in the background with retries, using only settings stored in the database ([0005](../adr/0005-email.md), [0003](../adr/0003-configuration.md)).

## Who uses it

Later features (sign-in codes, renewal reminders, the admin test button). No screen.

## Acceptance criteria

1. `EmailTransport` has `send(message)`. `createSmtpTransport` (nodemailer) and `createBrevoTransport` (Brevo's HTTP API, `POST /v3/smtp/email` with the `api-key` header) both implement it.
2. `emailTransportFor(clubId)` builds the SMTP or Brevo transport from the club's `email.transport` setting and the settings below; with `none` it throws `EmailNotConfiguredError`.
3. `email.smtpPassword` and `email.brevoApiKey` are secret settings (encrypted at rest); no email setting is read from an environment variable.
4. `sendEmail(clubId, { to, template, values })` renders the message and enqueues one `email.send` job for the club, returning its job ID. It throws `EmailNotConfiguredError`, and enqueues nothing, when the club's transport is `none` or it has no from address.
5. The `email.send` handler is registered in the worker with 5 retries. When the provider refuses a message the job fails with an `EmailSendError` whose message holds the provider's answer (the SMTP reply, or Brevo's HTTP status and message), so it shows on the failed job; the message never holds the password or API key.
6. Every message has a plain-text part and an HTML part. The subject and text come from `email.<template>.subject` and `.body` in `messages/en-US.json`; the HTML part is the same text, escaped, in paragraphs.
7. Tests run both adapters against fakes (a local SMTP server from `smtp-server` and a local HTTP server standing in for Brevo) and send no real email.

## Screens and states

None.

## Settings

| Key | Value | Default | Secret |
| --- | --- | --- | --- |
| `email.transport` | `none`, `smtp` or `brevo` | `none` | no |
| `email.from` | `{ name, address }` | `{ name: "", address: "" }` | no |
| `email.smtp` | `{ host, port, secure, username }` | `{ host: "", port: 587, secure: false, username: "" }` | no |
| `email.smtpPassword` | text | `""` | yes |
| `email.brevoApiKey` | text | `""` | yes |

## Out of scope

The admin screens that edit these settings and the test button (P0-13's "test button" comes with the admin area), Google Groups and groups.io transports (Phase 3), lists, bounces and delivery tracking.

## Assumptions

- The library choice is recorded in [ADR 0023](../adr/0023-email-libraries.md).
- The message is rendered when `sendEmail` is called, and the job payload holds the finished `to`, subject, text and HTML, so the worker needs no message files and a retry sends exactly the same email. The transport and the from address are read when the job runs, so a fixed setting helps the retries.
- `email.smtp.secure` true means TLS from the start (usually port 465); false means STARTTLS when the server offers it (usually port 587). An empty username sends without authentication.
- `email.send` retries 5 times, starting 60 seconds apart with backoff, so a short provider outage doesn't lose mail. `sendEmail` passes the same policy to `enqueue`, so a job queued before the worker first starts gets it too.
- A template value that is missing makes `renderEmail` and `sendEmail` throw, rather than send an email whose text is the message key.
- The pull request is about 550 changed lines (lockfile excluded), over the usual 400; about 250 of them are tests, and splitting the adapters from the job would leave the first part unused.
- The only template so far is `email.test`, the sample the admin test button will send, with the club name as `{clubName}`.
- The Brevo endpoint can be passed to `createBrevoTransport` and `emailTransportFor` so tests reach a local server; it is not a setting.
- The settings, secrets and audit modules now import each other with relative `.ts` paths, like `src/lib/jobs`, so `pnpm worker` can load the `email.send` handler with Node's built-in TypeScript support.
