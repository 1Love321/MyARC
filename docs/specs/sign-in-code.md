# Sign in with an emailed code

Requirements: P0-07, P0-13 (the code goes out through the club's transport)
Issue: #19

## The job

A person who can sign in types their email address, gets a code by email and pastes or types it to sign in, with no password, puzzle or memory test ([0016](../adr/0016-sign-in.md), [0013](../adr/0013-accessibility.md)).

## Who uses it

Everyone with a sign-in identity: members, officers, the treasurer and administrators.

## Acceptance criteria

1. `/sign-in` shows one email field and a "Send code" button. Sending posts to `/api/auth/email-otp/send-verification-otp`, and the club's transport delivers an email whose subject and text hold a 6-digit code (`email.signInCode` in `messages/en-US.json`).
2. After sending, the page shows a code field with `autocomplete="one-time-code"`, `inputmode="numeric"` and no length limit that blocks a paste; spaces and dashes in a pasted code are ignored. It says where the code went, and offers "Send a new code" and "Use a different email".
3. A code works for 10 minutes. Asking for a new code replaces the old one, so there is no time limit a member can't get past.
4. A wrong code shows "That code doesn't match" with how to fix it; an expired code shows "That code has run out" with "Send a new code"; after 3 wrong tries the code stops working and the page says to ask for a new one. Errors are announced (`role="alert"`) and the field is marked invalid.
5. Asking for codes and trying codes are rate-limited per client address (Better Auth's limits: 3 code emails a minute, 3 sign-in tries every 10 seconds); a limited request shows "Too many tries. Wait a minute, then try again."
6. An address with no sign-in identity in the club gets the same "code sent" page and no email, so the page doesn't reveal who is a member, and no user is created (sign-up is off).
7. A right code starts a session (the `better-auth.session_token` cookie) and takes the person to `/`.
8. Better Auth's `baseURL` is the club's `club.address` setting and its trusted origins are that address's origin only, also when `BETTER_AUTH_URL` and `BETTER_AUTH_TRUSTED_ORIGINS` are set. A request whose `Origin` is another site is refused.
9. A Playwright test signs in with a code captured from a local SMTP server, on phone and desktop in light and dark themes; axe (WCAG 2.2 AA) passes on both steps.

## Screens and states

`/sign-in`, a member screen that works on a phone:

- **Email step:** heading "Sign in", the email field, "Send code". Sending shows the button as busy ("Sending code…").
- **Code step:** "Check your email", where the code went, the code field, "Sign in" (primary), "Send a new code", "Use a different email". After a new code: a success alert "We sent a new code".
- **Errors:** an empty or malformed email or code is marked on the field; wrong, expired, too many tries, rate-limited and "couldn't send" each show an alert saying what to do.
- **Success:** the browser goes to `/`.
- **No club yet:** `/api/auth/*` answers 404; the installer (#17) comes first.

## Settings

| Key | Value | Default | Secret |
| --- | --- | --- | --- |
| `club.address` | The web address members use, an `http` or `https` origin such as `https://members.example.org` | `http://localhost:3000` | no |

The email settings come from [email-transports](email-transports.md).

## Out of scope

Passkeys (#20), the second-factor rule (#24), signing out and a signed-in home page, the admin screen that edits `club.address` (the installer, #17, sets it), and trusted-proxy settings for rate limiting behind a reverse proxy.

## Assumptions

- The install serves one club: requests to `/api/auth/*` belong to the first club (`listClubIds()[0]`, as backups do). A hosted multi-club service needs another design.
- The code email is sent straight from the request through `emailTransportFor` (`sendEmailNow`), not through the job queue: a code is useful for minutes, a retry minutes later would only confuse, and the member sees at once if sending failed.
- Better Auth is built once per club address and cached; the address is read from the setting on every request, so a changed address takes effect at once.
- Better Auth 1.7.32 reads `BETTER_AUTH_TRUSTED_ORIGINS` on every request with no option to stop it, so `patches/better-auth@1.7.32.patch` removes that read (two lines); the Dockerfile copies `patches/` so the image installs with it. `BETTER_AUTH_URL` is never read once `baseURL` is set.
- Codes are 6 digits, stored hashed, valid for 10 minutes, 3 tries each (Better Auth's default tries). Rate limits are Better Auth's defaults, kept in memory (one web process).
- The rate limit keys on `X-Forwarded-For` as Better Auth does; `next start` fills it with the client's address when no proxy set it.
- The code also goes in the email's subject ("Your sign-in code: 123456"), so it can be read and copied from a notification.
- The e2e tests use the first club in the database, set its address, transport and from address, and generate a master key file for the run when `MYARC_KEY_PATH` is not set. They change that club's settings in a development database.
