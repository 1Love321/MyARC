# Scheduled backups and restore

Requirements: P0-14 (backups to a volume and restore; upload to S3-compatible storage is #30)
Issue: #29 (two pull requests: the scheduled backup, then restore and the round-trip test)

## The job

The worker backs up the whole install on a schedule, so an administrator can rebuild it on a fresh machine with one documented command.

## Who uses it

The administrator who runs the install (no screen yet; the settings screen comes with the admin area).

## Acceptance criteria

1. The worker schedules a `backup.create` job from the `backup.schedule` setting (cron, in the club's time zone). Each run writes `myarc-backup-<UTC time>.tar.gz` to the backups volume (`/var/lib/myarc/backups`) holding `database.dump` (`pg_dump --format=custom` of the whole database), `uploads/` (the uploads volume), `master-key` and a `README.txt` note about the key.
2. After each backup, the oldest archives beyond the club's `backup.keep` setting are removed; other files in the folder are left alone.
3. `docker compose run --rm worker restore <file>` replaces the database, the uploads and the master key with the backup's, then applies newer migrations, grants the app role and forces row-level security as `pnpm db:migrate` does. A bare file name is read from the backups volume. It refuses, changing nothing, when the database already has clubs, unless `--replace` is given. A restore that fails leaves the database as it was. Documented in `docs/operations/backup.md`.
4. A test backs up a database with sample clubs and settings, restores it into an empty database, and finds the same row count in every table and the same club and setting rows, the same uploads and the same master key. `docker/check-volumes.sh` does the same in CI with the real image: back up, `docker compose down --volumes`, fresh install, restore.
5. Backups are written only to the backups volume: `createBackup` refuses a folder inside the app folder, the image creates the volume's mount point empty, and `.dockerignore` keeps `backups` out of the build.
6. `docker compose run --rm worker backup` writes a backup now.

## Screens and states

None.

## Settings

- `backup.schedule`: five cron fields, default `0 3 * * *` (03:00 daily in `club.timeZone`).
- `backup.keep`: how many archives to keep, 1 to 365, default 14.

## Out of scope

Upload to S3-compatible storage (#30), a settings screen, encrypting archives, and backups per club.

## Assumptions

- The backup covers the whole install, not one club, so the worker reads both settings from the first club (by ID); a single-club install has only one. A hosted multi-club service needs another design.
- The worker schedules backups when it starts. A changed `backup.schedule`, or the first club created after the worker started, takes effect at the next worker start until the settings screen reschedules on save.
- The archive holds the master key, as ADR 0003 requires; `README.txt` says to keep the archive as safe as the key. Archives are not encrypted.
- The worker mounts the secrets volume writable so `restore` can put back the key; the web app keeps it read-only.
- Restore turns the dump into SQL with `pg_restore --no-owner --no-privileges` and runs it with psql in the same transaction that drops the `public`, `drizzle` and `pgboss` schemas, so a failed restore leaves the database as it was; grants come from `migrate()`. The database password is not in the backup: the fresh install keeps its own.
- Restore is run with the web app and worker stopped (the guide says how); it does not stop them itself.
- The image installs Alpine's `postgresql18-client`, matching the `postgres:18-alpine` database.
- Backup and restore need a database login that is a superuser or has BYPASSRLS (the Docker install's and CI's are), because they read every club; with any other login they stop first with a clear `RowSecurityError`, tested with such a login. The tests that run `pg_dump` are skipped where the login is held to row-level security, as in cloud sessions.
- The round-trip unit test runs only where `pg_dump` is at least as new as the server; CI's check job has older client tools, so there the docker job's round trip is the proof.
- `src/lib/settings` and `src/lib/secrets` now import with relative `.ts` paths so the worker can read settings under Node's TypeScript support. `src/db/backup.ts` may be imported only from `src/worker` (ESLint).
- A failed backup is retried twice, five minutes apart.
- Tests that run `pg_dump` dump a migrated database of their own (`createScratchDatabase()` in `src/db/scratch-database.ts`), never the database the test run shares (since #219 a scratch database per `pnpm test` run): test files run in parallel and create and drop schemas there, and pg_dump 18 deadlocks with `drop schema ... cascade` (#108). The club and its settings stay in the run's shared database.
