# Strong sign-in for administrators and the treasurer

Requirements: P0-07
Issue: #24

## The job

People who hold the Administrator role or the Treasurer position use a passkey or an authenticator app, not only an emailed code, before they reach any officer page, so someone who gets into their email can't take over the club ([0016](../adr/0016-sign-in.md)).

## Who uses it

Administrators and the treasurer (and anyone else the setting names). Members who don't need it see no change.

## Acceptance criteria

1. The `auth.strongSignIn` setting lists the role keys and position names that need strong sign-in; it defaults to the `administrator` and `treasurer` roles and the `Treasurer` position. A person needs it when a role in the list reaches them (granted to them, to a position they hold today or a committee they belong to) or they hold a listed position today (names compared without case).
2. A sign-in is **strong** when the session was started with a passkey, or the person used their authenticator app (or a backup code) in it, or added their first passkey or authenticator app in it. A session started with only an emailed code is not strong. The installer's session is not strong.
3. A person who needs strong sign-in and whose session is not strong is sent to `/account/security` before any signed-in page loads (pages, server actions and the export download), except `/account/security` and `/account/passkeys`. The check runs on every request, so a person who gains the Treasurer position mid-session is sent there on their next page.
4. While their session is not strong, a person who needs strong sign-in and already has a passkey or authenticator app can't add or remove passkeys, turn the authenticator app on (or finish turning it on) or off, or make new backup codes (403, `STRONG_SIGN_IN_REQUIRED`). They use what they have; adding a new one would let anyone with their email in. After five wrong app or backup codes in 15 minutes, a signed-in person's code checks are refused (429, `TOO_MANY_ATTEMPTS`) until the oldest of them is 15 minutes old, even a right code. The count is kept in the `wrong_code` table (scoped by `club_id`), so it survives a restart and is shared by every process. Each wrong code is audited (`code.wrong`, with `kind` app or backup and the count), and so is the lock (`code.lock`), with the person as actor and target. Better Auth's `get-totp-uri`, `send-otp` and `verify-otp` routes are refused for everyone (MyARC doesn't use them).
5. `/account/security` ("Sign-in security", in everyone's menu) shows, when strong sign-in is needed and missing, a warning that says what to use (their passkey, their app, or either to set up). If the person has a passkey, the primary action is "Use your passkey", which signs in again with it and then says "You're signed in securely" with "Go to the dashboard". If they have none, "Add a passkey" (`/account/passkeys`, styled as the primary button) makes the session strong for their first passkey, and the authenticator app is offered too.
6. Authenticator app (Better Auth's twoFactor plugin, TOTP, no password): "Set up an authenticator app" moves focus to the setup steps: the setup key in groups of four with "Copy setup key", "Open the setup link" (`otpauth://`), and a "Code from your app" field (`autocomplete="one-time-code"`, numbers only). "Turn on the app" with a right code turns it on, makes the session strong and shows ten backup codes once (focus on their heading), with "Copy backup codes", "Print backup codes" and "I've saved my backup codes"; leaving the page doesn't show them again. An empty or wrong code marks the field invalid with the message under it and leaves the app off.
7. When the app is on and the session isn't strong, the page asks for the code from the app ("Check code"), or a backup code instead; a right one makes the session strong and says "You're signed in securely" with "Go to the dashboard".
8. No step asks the person to solve a puzzle or recall anything from memory: codes are read from the app or a saved list and can be pasted.
9. The new administrator the wizard signs in lands on `/account/security` and can add a passkey or set up the app there, so the first administrator can't be locked out.
9a. The page has a loading state and an error state with "Try again".
10. Unit tests cover the setting's default, required by role (administrator, treasurer), by position, through a role on a position, not required, a member given the Treasurer position mid-session in the same session, the installer's session starting weak, turning the app on and stepping up with a backup code, the route guard and the code lock (including after the auth module is reloaded, its audit entries, and the lock ending once the wrong codes are older than 15 minutes). Passkey sign-in and a first passkey making the session strong need a real WebAuthn ceremony, so the end-to-end tests cover them. End-to-end tests (phone and desktop, axe WCAG 2.2 AA) cover a member who isn't asked and a member given the Treasurer position mid-session; and, in light and dark themes, an administrator sent to the page who adds a first passkey, reaches an officer page and next time uses the passkey, and the authenticator app with backup codes, a wrong code and a backup code next time. The install test turns the app on from the wizard's session and opens an officer page.

## Screens and states

`/account/security`, a member screen inside the signed-in shell:

- **Needed and missing:** a warning alert, "Your roles need a passkey or an authenticator app", above the choices.
- **Passkeys:** how many passkeys the person has; "Use your passkey" (primary when needed) or "Add a passkey".
- **Authenticator app, off:** "Set up an authenticator app" (secondary), then the setup key, copy, link, code field and "Turn on the app".
- **Authenticator app, on, session not strong:** the code field and "Check code" (primary unless "Use your passkey" is), and "Use a backup code instead".
- **Authenticator app, on, session strong:** "Your authenticator app is on."
- **Backup codes:** shown once after turning the app on, in a list, with copy, print and "I've saved my backup codes".
- **Done:** "You're signed in securely" and "Go to the dashboard" after using a passkey, app code or backup code.
- **Loading and error:** "Loading your sign-in security…"; an error alert with "Try again".
- **Busy and errors:** each button reads "…" while it works; a wrong code or failure shows an alert next to its form.

## Settings

| Key | Value | Default | Secret |
| --- | --- | --- | --- |
| `auth.strongSignIn` | `{ roles: string[], positions: string[] }`: role keys and position names that need strong sign-in | `{ roles: ["administrator", "treasurer"], positions: ["Treasurer"] }` | no |

## Out of scope

An admin screen to change `auth.strongSignIn` (it is a database setting, read and written through `src/lib/settings`), turning the authenticator app off from the page, recovering a person who lost every passkey and backup code (another administrator removes them: a later issue), a QR code for the setup key, remembering a device, and emailing a second code.

## Assumptions

- The default also names the `treasurer` role, so someone granted it directly is covered, not only the holder of the Treasurer position.
- Positions are named, not identified, in the setting, since a default can't know a club's position IDs. Renaming a position takes it out of the list.
- The session's strength is a `strong` column on Better Auth's `session` table (an additional field, never set from a request body). Better Auth's own two-factor challenge doesn't run for emailed-code sign-in (it hooks only password, username and phone sign-in), so MyARC still uses the twoFactor plugin from [0016](../adr/0016-sign-in.md) for the app and backup codes but marks sessions and enforces the rule itself in `src/lib/auth/strong.ts`. That is how 0016's "the two-factor plugin enforces a second factor" is carried out, not a change to it.
- Better Auth counts wrong codes only in its own sign-in challenge, so MyARC counts a signed-in person's wrong codes itself (five per 15 minutes) in the `wrong_code` table (#112). The emailed-code request limit is still kept in memory; it is outside #112.
- The window slides: a wrong code stops counting 15 minutes after it was given, and rows older than that are deleted at the person's next code check. A right code doesn't clear the count, as before.
- Code checks for one person run one at a time (a transaction advisory lock on the user), so parallel guesses can't all slip under the count.
- A rejected code that Better Auth answers with any 4xx counts as wrong, as before; a 5xx doesn't.
- A person's first passkey or authenticator app makes their emailed-code session strong. That is how the first administrator, and anyone newly given the role, gets in; after that, only using a passkey or the app does.
- The route guard applies only while the person needs strong sign-in: members keep adding and removing passkeys from a code sign-in as before. A passkey or app a member adds before they become an officer counts for them later.
- Turning the app on uses Better Auth's `allowPasswordless` (MyARC has no passwords) and its default ten backup codes and 30-second, six-digit codes.
- The setup key is shown as text and a link rather than a QR code, which screen-reader users can't read; a QR code needs a new library and can come later.
- In the install guide's setup (reached at the default `http://localhost:3000`), the club address matches, so the new administrator can add a passkey or the app. The end-to-end server runs on another port, so the install test sets the address to it first; its virtual authenticator doesn't answer inside the install test, so that test uses the app.
- The loading state follows the passkeys page's (a muted line, no shell), since the shell itself reads the database.
- The work is split into two pull requests: part 1 is the server side (setting, session strength, route guard, unit tests); part 2 the redirect, the page and its end-to-end tests.
