# Installer: finish the wizard signed in

Requirements: P0-03, P0-07, P0-11
Issue: #103

## The job

The volunteer who installs MyARC finishes the first-run wizard signed in as the club's first administrator and lands on the dashboard, with no email settings needed, so a new install reaches the dashboard through the browser alone.

## Who uses it

The volunteer who installs MyARC, once, at the end of the wizard. Nobody else can use this path.

## Acceptance criteria

1. When `install(input)` succeeds, the same transaction that creates the club and its first administrator also creates one Better Auth session for that administrator's user, and `install` returns the session cookie (name, signed value and attributes) beside `{ ok: true, clubId, personId }`.
2. The session is audited in the club's chain: a `session.create` entry with actor `system`, target the user, and `after: { personId, method: "install" }`, written after `install.complete`; `verifyClub` finds the chain intact.
3. If creating the session fails, the whole install rolls back: no club, person, user or session remains, and the installer is still available.
4. When `install` refuses (invalid answers or already installed) no session is created and no cookie is returned. A second install, valid or not, creates no session for anyone. Of two installs run at once, exactly one creates a session, for its own administrator.
5. The server action `installClub` sets the session cookie on the response (httpOnly, path `/`, SameSite Lax, Secure when the club address is https, max age the session's lifetime) and returns `{ ok: true, clubId, personId }` to the browser, never the token. On refusal it sets no cookie.
6. The cookie is the one Better Auth reads: `signedInPerson` with it returns the new administrator.
7. A Playwright test runs a fresh install with `email.transport` left at `none`, completes the wizard with the keyboard alone and lands on the dashboard signed in as the new administrator, with no WCAG 2.2 AA violations on the dashboard in light and dark themes, and saves phone and desktop screenshots of it.
8. `docs/install.md` describes finishing the wizard signed in, with no workaround, and tells the administrator to set up email next so others can sign in.

## Screens and states

No new screen. The wizard's success state changes: after "Create club" the browser goes to the dashboard, signed in. Loading, error and already-installed states are unchanged (docs/specs/install-wizard.md).

## Settings

None new. The cookie follows the `club.address` setting as Better Auth's own cookies do; at install time it is the default address.

## Out of scope

Requiring a passkey or second factor of administrators (#24), signing in with a passkey (#20), the email settings screen (#27).

## Assumptions

- The session is created inside `install`'s transaction rather than by a separate sign-in step or token, so there is nothing to replay: it exists only if this very call created the club, and only for the user this call created. "Works once" and "only while the club is not installed" follow from `install`'s own guarantees (one club, refused once installed, concurrency-safe).
- After the wizard the administrator lands on the dashboard, not on the passkeys screen: signing in with a passkey (#20, pull request #101) has not merged, so a passkey added now could not yet be used to sign in. Once #20 lands, #24 sends administrators to add one.
- The cookie is signed like Better Auth's own (`<token>.<base64 HMAC-SHA-256 of the token with the Better Auth secret>`), using Better Auth's cookie name and attributes from its context, so Better Auth reads it unchanged.
- The audit action is `session.create` with `method: "install"`, so a later sign-in audit can use the same action with other methods.
- The session gets Better Auth's default lifetime (7 days) and no IP address or user agent, since it is created outside a Better Auth request.
- `createSessionIn` is exported from `src/lib/auth` because the installer needs it inside its own transaction; its only caller is `install()`, and it must stay that way (a review check, not a code guard).
