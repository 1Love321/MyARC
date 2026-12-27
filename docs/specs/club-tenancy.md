# Database base and club tenancy

Requirements: P0-10
Issue: #2

## The job

Give every later feature one safe way to store and read a club's records, so that no query can see another club's rows, even when it forgets a club filter.

## Who uses it

Contributors and scheduled Claude Code runs writing later features. No screen.

## Acceptance criteria

1. `pnpm db:migrate` applies the Drizzle migrations in `drizzle/` to an empty database, and running it a second time succeeds and changes nothing.
2. A `club` table exists. A test reads every table in the Drizzle schema and fails if any table other than `club` lacks a non-null `club_id` column with a foreign key to `club.id`.
3. `withClub(clubId, fn)` runs `fn` inside one transaction in which `current_setting('app.club_id')` equals `clubId` (set with `set_config(..., true)`, so it ends with the transaction). It rejects a value that is not a UUID. `src/db/index.ts` exports `withClub` and the schema only; ESLint fails any import of `src/db/client.ts` from outside `src/db/`.
4. `clubPolicy()` in `src/db/rls.ts` adds a policy to a Drizzle table that allows a row only when its `club_id` equals `app.club_id`, for reads and writes; adding it enables row-level security on the table. `pnpm db:migrate` then forces row-level security on every table that has it enabled, so the table owner is held to the policy too.
5. Inside `withClub`, queries run as a role that is neither a superuser nor has `BYPASSRLS`. When the connection role bypasses row-level security, `withClub` switches to the `myarc_app` role for the transaction, which `pnpm db:migrate` creates; if that role is missing, `withClub` throws instead of running unguarded.
6. A test inserts rows for clubs A and B and proves that inside `withClub(A)`, with queries that have no club filter, club B's rows cannot be read, updated or deleted, and a row for club B cannot be inserted.
7. A test proves that outside `withClub`, on the pool's connections after `withClub` has run, `app.club_id` is unset and no club rows are visible to the app role.
8. A test checks, against the migrated database, that every table in the `public` schema has row-level security enabled and forced and at least one policy.

## Screens and states

None.

## Settings

None. The database connection comes from `DATABASE_URL`, which CI already sets; it is infrastructure, not a club setting.

## Out of scope

Domain tables (people, payments and so on), the audit log (issue for P0-11), production database roles and passwords (issue #9), and a way to list clubs across tenants for a hosting operator.

## Assumptions

- Row-level security guards against queries that forget a club filter, not against code inside `withClub` that deliberately runs `reset role` or changes `app.club_id` with raw SQL. Issue #9 can close that by giving installs a login role that does not bypass row-level security, so there is nothing to reset to.
- `DATABASE_URL` is the one connection setting. When it is unset and `NODE_ENV` is not `production`, the development URL from `CLAUDE.md` is used, so `pnpm test` works in a fresh checkout.
- The app keeps one login role (the one in `DATABASE_URL`, which also owns the tables). Instead of a second login and password, `withClub` runs `SET LOCAL ROLE myarc_app` when that role is a superuser or has `BYPASSRLS` (as in CI and the Docker development database). When it is an ordinary role (as in cloud sessions), forced row-level security already holds it to the policies. Issue #9 can give installs a separate login role without changing this code.
- `myarc_app` is created by `pnpm db:migrate` with `NOLOGIN NOSUPERUSER NOBYPASSRLS` and gets select, insert, update and delete on the app's tables, including tables added by later migrations (default privileges).
- Forcing row-level security and creating the role happen in the migrate command after Drizzle's migrations, because Drizzle Kit 0.31 has no option for `FORCE ROW LEVEL SECURITY` or conditional role creation. Both steps are idempotent.
- The `club` table has its own policy, `id = app.club_id`, so a club can see only its own row. A new club is created inside `withClub(newId, ...)`.
- `app.club_id` is read with `nullif(current_setting('app.club_id', true), '')::uuid`, so outside `withClub` the policy matches no rows rather than raising an error.
- `pnpm db:migrate` takes a PostgreSQL advisory lock, so two migrate runs at once (such as parallel test files) do not race.
- The migrate command runs with Node's built-in TypeScript support, so files in `src/db/` import each other with `.ts` extensions (`allowImportingTsExtensions` in `tsconfig.json`).
- pnpm is told not to run esbuild's install script (`allowBuilds` in `pnpm-workspace.yaml`); Drizzle Kit's esbuild uses its prebuilt binary package.
