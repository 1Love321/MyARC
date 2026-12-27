# Sign-in core

Requirements: P0-07, P0-10
Issue: #13

## The job

Set up Better Auth as [0016](../adr/0016-sign-in.md) decides, so the sign-in screens (#19, #20) and the second-factor rule (#24) build on tables that follow [0002](../adr/0002-tenancy.md) and a secret that comes from the master key.

## Who uses it

Server code only. No screen.

## Acceptance criteria

1. Better Auth's `user`, `session`, `account`, `verification`, `passkey` and `two_factor` tables are in the Drizzle schema, each with a non-null `club_id` that references `club.id` and the club row-level-security policy (checked by `src/db/schema.test.ts`).
2. A `person` table has `club_id`, `name`, an optional `email` and a nullable, unique `user_id` that references `user.id`.
3. `createUserForPerson(clubId, personId)` creates a user with the person's name and email (compared without case), in the person's club, and links it through `person.user_id`; calling it again returns the same user.
4. `updatePersonContact(clubId, personId, { name, email })` changes the person and, when the person has a user, the user's name and email in the same transaction (if the user's change fails, the person is unchanged); a change to the user through Better Auth (`internalAdapter.updateUser`) changes the person too.
5. The Better Auth `secret` equals `deriveKey("myarc:better-auth")` in base64url, also when `BETTER_AUTH_SECRET` and `BETTER_AUTH_SECRETS` are set; no MyARC source file reads a `BETTER_AUTH_*` environment variable (the env test from P0-04 still passes).
6. The organization plugin is not installed; the passkey and two-factor plugins are.
7. With a person, user and session in each of clubs A and B: club A's session cookie resolves to its user only under club A, and under club A only club A's people can be read.

## Screens and states

None.

## Settings

None yet. The relying party for passkeys and the email transport come with #19 and #20.

## Out of scope

- The `/api/auth/[...all]` route, the sign-in screens and the emailOTP plugin: they need to know which club a request is for and the email transport, so they come with #17, #19 and #20.
- Enforcing a passkey or second factor for administrators and the treasurer (#24).

## Assumptions

- `withAuth(clubId, fn)` runs `fn` in one `withClub` transaction; Better Auth's Drizzle adapter reaches the database through a proxy that forwards to that transaction (`AsyncLocalStorage`), so every Better Auth query runs under row-level security. Using it outside `withAuth` throws.
- `club_id` on the sign-in tables defaults to the transaction's club (`app.club_id`), so Better Auth needs no change to set it; on `user` it is also an `additionalFields` field filled from the current club and not accepted from input.
- Ids are UUIDs (`advanced.database.generateId: "uuid"`) so `person.user_id` matches the rest of the schema; timestamps have time zones.
- A person without an email cannot get a user: `createUserForPerson` throws `PersonEmailMissingError`.
- Better Auth telemetry is turned off.
- `person.email` is not unique; `user.email` is unique across the install, as 0016's consequences say.
- Better Auth stores emails in lowercase. The user's email is the person's in lowercase; the person keeps its own spelling, and a user change that only differs in case leaves it alone. Changing the email clears `emailVerified`.
- Better Auth 1.7.32 still reads `BETTER_AUTH_URL` (only while no `baseURL` is set) and `BETTER_AUTH_TRUSTED_ORIGINS` (always) itself; neither has an option to turn it off. The secret, the part that matters most, is closed by passing both `secret` and `secrets`. #19 must set `baseURL` from the club's address, and the trusted-origins read should be raised upstream or patched before sign-in goes live.
- Removing a user sets `person.user_id` to null, keeping the person.
