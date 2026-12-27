# Settings store

Requirements: P0-04
Issue: #4

## The job

Give server code one typed way to read and change a club's settings, kept in the database with defaults, and with secret settings encrypted by the master key, so no setting has to come from an environment variable ([0003](../adr/0003-configuration.md)).

## Who uses it

Server code only: later features read their settings through it, and the admin area (a later issue) will edit them. No screen.

## Acceptance criteria

1. A `setting` table has `club_id` (non-null, foreign key to `club.id`), `key` (text), `value` (jsonb) and `is_secret` (boolean), is unique on (`club_id`, `key`) and has the club row-level-security policy.
2. A registry declares each setting with `defineSetting({ schema, default, secret })` under its key; each default passes its own zod schema (checked by a test).
3. `getSetting(clubId, key)` returns the registry default when the club has no row for `key`, and the stored value once one is set.
4. `setSetting(clubId, key, value)` validates `value` with the setting's schema and stores it, replacing any earlier value; an invalid value throws `SettingValueError` and changes nothing.
5. `getSetting` and `setSetting` throw `UnknownSettingError` for a key that is not in the registry, and TypeScript rejects such a key at compile time.
6. A secret setting is stored with `is_secret` true and its `value` is the output of `encryptSecret`, so the raw column never contains the plain value; `getSetting` decrypts it and returns the original value.
7. Settings are per club: a value set for club A is not returned for club B.
8. `setSetting` records an audit entry (`recordAudit`, P0-11) in the same transaction: action `setting.update`, target type `setting`, target ID the key, the actor passed in (or `system`), and `before` and `after` as `{ value }`. A secret setting's entry has `before` and `after` null. A rejected value writes no entry.

## Screens and states

None.

## Settings

The registry starts with one setting: `club.timeZone`, an IANA time zone name, default `UTC`, not secret. It is the time zone `src/lib/format.ts` callers pass in.

## Out of scope

- The admin screens that edit settings (P0-04 "edited in the admin area" comes with the admin area).
- Settings for features that don't exist yet; each feature adds its own to the registry.
- Re-encrypting secrets after a master key rotation.

## Assumptions

- Settings are typed with zod 4 ([0022](../adr/0022-settings-validation.md)), as the issue asks.
- `getSetting` and `setSetting` each open their own `withClub` transaction; nothing yet needs them inside a larger one.
- A secret value is serialized with `JSON.stringify`, encrypted with `encryptSecret`, and stored as a JSON string in `value`. Whether a stored row is decrypted is decided by its own `is_secret`, so a row written before a setting became secret still reads.
- A stored value that no longer passes the setting's schema (for example after the schema changes) makes `getSetting` throw `SettingValueError` rather than silently fall back to the default.
- `SettingValueError` messages never include the value, so a rejected secret is not written to logs.
- `createSettings(registry)` builds the functions for any registry; the app's `getSetting` and `setSetting` are built from `src/lib/settings/registry.ts`. Tests use their own registry, so they need no fake app settings.
- `club.timeZone` defaults to `UTC` and must be one of `Intl.supportedValuesOf("timeZone")` or `UTC`; the first-run setup (a later issue) asks the administrator for the real one.
- `setSetting` takes a transaction-level advisory lock on (club, key) before reading the earlier value, so concurrent writes, the first included, each record the right `before`.
- `setSetting` takes an optional `{ actor }`, defaulting to `system`, until sign-in (P0-07) gives a person's ID.
- The audit entry's `before` is null when the club had no stored value (it was using the default), and the values are hidden when either the new or the earlier row is secret.
- The tests leave their sample clubs in the database, because the audit log's trigger blocks deleting a club with audit entries.
- Setting keys are dotted camelCase names starting with the area, such as `club.timeZone`.
