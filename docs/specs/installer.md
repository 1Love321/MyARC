# Installer logic

Requirements: P0-03
Issue: #17

## The job

The server-side steps of the web installer: while the install has no club, one call creates the club, its settings and its first administrator, writes the audit log, and from then on the installer refuses to run again.

## Who uses it

The volunteer who installs MyARC, through the first-run wizard (#18). No screen in this issue.

## Acceptance criteria

1. `installState()` in `src/lib/install` returns `"needs-install"` while the database has no club and `"installed"` once one exists.
2. `install(input)` validates the club name (1 to 200 characters after trimming), state (one of the 50 states and DC, as its two-letter code), entity type (`unincorporatedAssociation` or `nonprofitCorporation`), time zone (an IANA name, as the `club.timeZone` setting accepts), fiscal year start (a month from 1 to 12), optional primary and secondary colors (`#rrggbb`), an optional logo (PNG, JPEG or WebP, at most 256 KB, whose bytes match its type, with alt text of 1 to 200 characters), and the first administrator's name (1 to 200 characters) and email address.
3. Invalid input changes nothing and returns `{ ok: false, reason: "invalid", errors }`, one entry per invalid field with the field's name and a code: `required`, `invalid` or `tooBig`.
4. Valid input creates the club with its name and stores the state, entity type, time zone, fiscal year start, colors and, when given, the logo as club settings (`club.state`, `club.entityType`, `club.timeZone`, `club.fiscalYearStart`, `club.colors`, `club.logo`).
5. It creates the default roles, a person with the administrator's name and email, a user for that person, and grants the person the Administrator role, so `can(person, "admin.settings")` is true. It returns `{ ok: true, clubId, personId }`.
6. Each step writes an audit entry in the new club's chain (`club.create`, `setting.update` for each setting stored, `role.create`, `person.create`, `user.create`, `role.grant`, `install.complete`, then `session.create` since #103), and `verifyClub` finds the chain intact.
7. All of it runs in one transaction: if any step fails, no club, person, user or setting remains, and the installer is still available.
8. Once a club exists, `install` returns `{ ok: false, reason: "already-installed" }` for any input, valid or not, and changes nothing. Two installs started at the same time create exactly one club.
9. The server action `installClub` in `src/app/install/actions.ts` reads the wizard's form fields (and the logo as an uploaded file) and returns `install`'s result.

## Screens and states

None. The wizard (#18) shows the errors and redirects after `installed`.

## Settings

New club settings, with defaults for a club that has not set them: `club.state` (`""`), `club.entityType` (`""`), `club.fiscalYearStart` (1, January, as the glossary says), `club.colors` (`{ primary: "", secondary: "" }`, the design system's colors) and `club.logo` (`null`). `club.timeZone` already exists.

## Out of scope

The wizard screens and redirects (#18), the branding screen, call sign and moving the logo to the uploads volume (#26), tax status (Phase 6), signing the administrator in (#19 and later sign-in issues; the installer itself signs the first administrator in since #103, see [install-sign-in.md](install-sign-in.md)).

## Assumptions

- Deciding that no club exists means reading across clubs, so `installState` and `install` need a database login that is a superuser or has BYPASSRLS, as the Docker install's, CI's and the backups' do. With any other login they throw `InstallRoleError` instead of reporting `needs-install` and letting a second club be created.
- `withNewClub(name, fn)` in `src/db/install.ts` (imported directly, like `src/db/operator.ts`, not through `@/db`) takes a PostgreSQL advisory lock, checks that no club exists, inserts the club and runs `fn` in the same transaction, scoped to the new club as `withClub` is. That is what makes concurrent installs safe; it lives in `src/db` because only `src/db` reaches the connection.
- ESLint lets only `src/lib/install` import `src/db/install.ts`, and only test files and the unit test run's setup (`src/db/test-run-database.setup.ts`) import the test helper `src/db/scratch-database.ts`, which gives each installer test an empty database of its own.
- Optional fields (colors, logo) may be left out, empty or `null`.
- One install has one club. A hosted multi-club service needs another way to create clubs.
- Settings and the user are written inside the installer's transaction through `writeSetting` and `createUserForPersonIn`, the transaction-taking forms of `setSetting` and `createUserForPerson`.
- The audit actor is `"system"` for every step, since no one is signed in yet.
- Fiscal year start is a month; the fiscal year starts on its first day.
- Entity type is the legal form only (unincorporated association or nonprofit corporation); 501(c) status is a separate tax status for Phase 6.
- The logo is written to the uploads volume through `src/lib/uploads` (#26, [branding.md](branding.md)) and the `club.logo` setting keeps its file name, type and alt text; it is limited to 256 KB. SVG is not accepted, since it can carry scripts.
- Colors are stored lowercased. The contrast adjustment happens when the theme is built (`clubTheme`), so any `#rrggbb` color is accepted.
- Validation codes are machine codes; the wizard (#18) turns them into messages from the message file.
- The installer does not add the `/api/auth` route: nothing in this issue signs in.
