# Automatic migrations at start, version and release notes

Requirements: P0-15
Issue: #11

## The job

An administrator upgrades by pulling a new image and restarting; the web container brings the database up to date before it serves, and the app knows its version and release notes.

## Who uses it

The administrator who installs and upgrades the server. The admin area that shows the version and release notes to administrators comes later.

## Acceptance criteria

1. Given pending migrations, when the `web` container starts, `docker/entrypoint.sh --migrate <command>` applies them, logs `Database migrations applied.`, and only then runs `<command>` (the web server). In `docker-compose.yml` and the image's default command, `web` starts this way.
2. Given migrations are still pending, when the `worker` starts, it waits (polling every 2 seconds, logging once that it is waiting) until none are pending, and only then logs `Worker started.`. It gives up with a non-zero exit after 5 minutes, so the restart policy tries again.
3. Given one process holds the migration advisory lock, a second `migrate()` does not apply anything until the lock is released. Given two `migrate()` calls start at once on a pending migration, the migration runs once: it is recorded once and its statements take effect once.
4. `getVersion()` returns the `version` from `package.json`.
5. `parseChangelog(text)` turns a `CHANGELOG.md` in the Keep a Changelog format into a list of releases, newest first, each with its version (`Unreleased` for the unreleased section), its date or `null`, and its sections (`Added`, `Changed`, `Fixed`...) with their items. `getReleaseNotes()` returns the parsed `CHANGELOG.md` from the repository root, which the image includes.
6. Given a migration fails, `migrate()` rejects, no statement of any migration in that run stays applied and nothing new is recorded. `node src/db/migrate.ts` then prints `Database migrations failed` with the cause and says the database was left as it was, and exits non-zero; `docker/entrypoint.sh --migrate` then exits non-zero without running the command, so the container stops.
7. The CI `docker` job proves on a real Docker daemon that a fresh `docker compose up -d` records the migrations without running them by hand, that the web log shows they were applied before the server started, and that the worker started.

## Screens and states

None. Showing the version and release notes in the admin area is out of scope (no admin area exists yet).

## Settings

None.

## Out of scope

- The admin screen with the version and release notes.
- Publishing images and release tags (#10), and the upgrade guide.
- Down migrations: a failed upgrade is fixed by a new image, or by restoring a backup (#29).

## Assumptions

- `--migrate` is an option of the existing entrypoint rather than a new script, so `web` and `worker` still differ only by their command.
- The worker checks for pending migrations the way Drizzle does: a migration in `drizzle/meta/_journal.json` newer than the last one recorded in `drizzle.__drizzle_migrations` is pending; a missing table means all are pending.
- Drizzle applies all pending migrations of a run in one transaction, so a failure rolls all of them back. The bookkeeping schema and table `drizzle.__drizzle_migrations` are created before that transaction and may stay on a first, failed run; they hold no data.
- `migrate()` takes optional `migrationsFolder`, `migrationsSchema` and `migrationsTable`, so tests can run isolated migrations in their own schema instead of touching the real ones.
- The worker gives up after 5 minutes (a slow upgrade on a small server should finish well before that); this is a constant, not a setting.
- `CHANGELOG.md` follows [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/); the version is read with a JSON import of `package.json` and the changelog from the working directory (`/app` in the image, the repository root in development).
- When securing the tables fails after the migrations committed, the message says so instead of claiming the database is unchanged; both steps are safe to repeat on the next start.
- With `restart: unless-stopped`, a web container whose migrations fail stops and Compose starts it again, logging the same message each time, until the cause is fixed.
