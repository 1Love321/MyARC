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
4. A wrong code shows "That code doesn't match" with how to fix it; an expired code shows "That code has run out" with "Send a new code"; the third wrong try uses the code up and the page says "That code no longer works" and to send a new one. Errors are announced (`role="alert"`) and the field is marked invalid. A failure to sign in for any other reason says "You couldn't be signed in", not that sending failed.
5. Asking for codes and trying codes are rate-limited per client address (Better Auth's limits: 3 code emails a minute, 3 sign-in tries every 10 seconds), and code emails are also limited to 5 every 15 minutes per email address whatever client asks; a limited request shows "Too many tries. Wait a minute, then try again." and leaves the current code working.
6. An address with no sign-in identity in the club gets the same "code sent" page and no email, so the page doesn't reveal who is a member, and no user is created (sign-up is off).
7. A right code starts a session (the `better-auth.session_token` cookie) and takes the person to `/`. `signedInPerson(clubId, headers)` in `src/lib/auth` returns the signed-in person for a request, or null.
8. Better Auth's `baseURL` is the club's `club.address` setting and its trusted origins are that address's origin only, also when `BETTER_AUTH_URL` and `BETTER_AUTH_TRUSTED_ORIGINS` are set. A request whose `Origin` is another site is refused.
9. A Playwright test signs in with a code captured from a local SMTP server, on phone and desktop in light and dark themes; axe (WCAG 2.2 AA) passes on both steps.

## Screens and states

`/sign-in`, a member screen that works on a phone:

- **Layout:** a "Skip to main content" link, a header with the club's logo (`club.logo`, from the installer, with the club's name as its text) or, without one, the MyARC lockup and the club's name, the form in `main`, and a footer with the "Powered by MyARC" badge. The page title is "Sign in · {club name}".
- **Email step:** heading "Sign in", the email field, "Send code". While sending, the pressed button reads "Sending code…" and a status line announces it.
- **Code step:** "Check your email", where the code went, the code field, "Sign in" (primary), "Send a new code", "Use a different email". After a new code: a success alert "A new code is on its way".
- **Errors:** an empty or malformed email or code is marked on the field; wrong, expired, too many tries, rate-limited and "couldn't send" each show an alert saying what to do.
- **Success:** the browser goes to `/`.
- **No club yet:** `/api/auth/*` answers 404; the installer (#17) comes first.

## Settings

| Key | Value | Default | Secret |
| --- | --- | --- | --- |
| `club.address` | The web address members use, an `http` or `https` origin such as `https://members.example.org` | `http://localhost:3000` | no |

The email settings come from [email-transports](email-transports.md).

## Out of scope

Passkeys (#20), the second-factor rule (#24), signing out and a signed-in home page, the admin screen that edits `club.address` (until then it keeps its default unless set in the database), and trusted-proxy settings for rate limiting behind a reverse proxy.

## Assumptions

- The install serves one club: requests to `/api/auth/*` belong to the installer's club (`installedClubId()` from `@/lib/install`, the oldest club). A hosted multi-club service needs another design.
- The code email is sent straight from the request through `emailTransportFor` (`sendEmailNow`), not through the job queue: a code is useful for minutes, a retry minutes later would only confuse, and the member sees at once if sending failed.
- Better Auth is built once per club address and cached; the address is read from the setting on every request, so a changed address takes effect at once.
- Better Auth 1.7.32 reads `BETTER_AUTH_TRUSTED_ORIGINS` on every request with no option to stop it, so `patches/better-auth@1.7.32.patch` removes that read (two lines); the Dockerfile copies `patches/` so the image installs with it. `BETTER_AUTH_URL` is never read once `baseURL` is set. An option to turn the read off is requested upstream in [better-auth/better-auth#13674](https://github.com/better-auth/better-auth/issues/13674); drop the patch once a release has it.
- Codes are 6 digits, stored hashed, valid for 10 minutes, 3 tries each (Better Auth's default tries). Rate limits are Better Auth's defaults, kept in memory (one web process).
- The rate limit keys on `X-Forwarded-For` as Better Auth does; `next start` fills it with the client's address when no proxy set it.
- Better Auth's per-client limits key on `X-Forwarded-For`, which `next start` passes through from the client, so a hostile client can step around them. The per-address limit (5 code emails every 15 minutes, in memory, checked before Better Auth so a refused request doesn't replace the current code) and the 3 tries per code still bound guessing: at most 15 guesses in 15 minutes against a million codes. Trusted-proxy settings come with the deployment docs.
- Sending happens during the request, so a member's address answers more slowly than an unknown one, and if the transport is broken a member's address shows "The code couldn't be sent" while an unknown one shows the usual page. Both reveal membership only to someone timing requests or while email is broken; accepted for Phase 0.
- The page counts wrong tries for the current code (3, as Better Auth allows) so it can say the code is used up on the third, before Better Auth's own answer on a fourth try.
- `/api/auth/*` answering 404 with no club is not covered by a test: the test database always holds clubs from other tests.
- The code also goes in the email's subject ("Your sign-in code: 123456"), so it can be read and copied from a notification.
- The e2e tests use the installer's club, creating one if the database has none,, set its address, transport and from address, and generate a master key file for the run when `MYARC_KEY_PATH` is not set. They change that club's settings in a development database.
- The work is split into two pull requests to stay near the size limit: part 1 is the server side (the setting, the `/api/auth` route, emailOTP, the patch and the unit tests for criteria 1, 3, 5, 6 and 8 at the API level); part 2 is the `/sign-in` screen and the end-to-end test (criteria 2, 4, 7 and 9 on the page).
- The club's logo is made for light backgrounds (brand/2-club-branding.md) and the contrast check against each theme isn't built yet, so the sign-in page always shows it on a light plate with `radius-md` and `space-1` padding: `surface-raised` in the light theme and `ink` (near-white) in the dark theme, as there is no fixed white token.
- The club-logo end-to-end test changes the club's logo, so it runs in its own Playwright projects after the others and removes the logo when done; the other screenshots always show the page without a club logo.
