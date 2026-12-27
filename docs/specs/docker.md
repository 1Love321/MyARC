# Docker image and Compose with generated secrets

Requirements: P0-01, P0-02
Issue: #9

## The job

A volunteer installs MyARC with one `docker compose up -d`: no `.env` file and no file edits, with the database password and master key generated on first start and kept across upgrades.

## Who uses it

The administrator who installs and upgrades the server. No member sees it.

## Acceptance criteria

1. A multi-stage `Dockerfile` on `node:26.15.0-alpine` (the version in `.nvmrc`) builds one image. In `docker-compose.yml` the `web` and `worker` services use that image and differ only by `command`.
2. Given an empty secrets folder, `docker/init.sh <folder>` creates `db-password` (48 lowercase hex characters, mode 0444) and `master-key` (32 random bytes in base64, mode 0400, which `loadMasterKey()` accepts). Run as root, it gives both files to the image's `node` user (uid 1000).
3. Given either file already exists, `docker/init.sh` leaves it byte for byte unchanged, and running it again changes nothing. Given an existing file is empty, it exits non-zero without touching it.
4. Two runs on different empty folders generate different passwords and keys.
5. `docker/entrypoint.sh <command>` runs the command with `MYARC_KEY_PATH` defaulting to `/run/myarc-secrets/master-key` and `DATABASE_URL` built from the `db-password` file next to the key (`postgres://myarc:<password>@db:5432/myarc`). Values already set are kept.
6. The Compose `init` service runs `docker/init.sh` once on the `myarc-secrets` volume before `db`, `web` and `worker` start; PostgreSQL reads its password from that volume (`POSTGRES_PASSWORD_FILE`), so no password is written in the Compose file.
7. `docker compose up -d --wait web worker` on a fresh checkout, after `docker compose build`, starts `web`, `worker` and `db`; `http://localhost:3000/` answers 200, and the web container connects to PostgreSQL with the generated password (it applies the migrations at start, [upgrades.md](upgrades.md)). Checked by `docker/check-volumes.sh` in CI.
8. After `docker compose down` (containers removed, volumes kept) and `docker compose up -d --wait web worker` again, the master key and database password are unchanged, the applied migrations are still recorded, and the web container still connects. Checked by `docker/check-volumes.sh` in CI.
9. The development database still runs for `pnpm dev` with `docker compose --profile dev up -d dev-db` on `127.0.0.1:5432` with the development URL in CLAUDE.md; plain `docker compose up -d` doesn't start it.

## Screens and states

None.

## Settings

None. `DATABASE_URL` and `MYARC_KEY_PATH` are set by the entrypoint from the secrets volume ([0003](../adr/0003-configuration.md)).

## Out of scope

- Publishing amd64 and arm64 images ([release-images.md](release-images.md), #10).
- Running migrations automatically at start: see [upgrades.md](upgrades.md) (#11).
- The job queue and real worker (#12, `docs/specs/job-queue.md`).
- The install guide (#33) and backups of the secrets volume (#29).

## Assumptions

- The worker is `node src/worker/index.ts` (`pnpm worker`), the pg-boss job queue from #12 (`docs/specs/job-queue.md`); it exits cleanly on SIGTERM or SIGINT.
- The image is `ghcr.io/hawkaz/myarc:latest` with a `build` section (#10, [release-images.md](release-images.md)): Compose pulls the published image, or builds it when it is missing.
- Alpine is used (smaller, and Next.js runs on musl); the image runs as the `node` user. Only `init` runs as root, to give the files to that user.
- `db-password` is readable by every user in the containers that mount it, because PostgreSQL reads it as its own `postgres` user; the volume is mounted read-only and only in `db`, `web` and `worker`.
- The password is hex, so it needs no escaping in the database URL.
- The entrypoint finds `db-password` in the folder that holds the master key, so it needs no other variable and tests can point it at a temporary folder through `MYARC_KEY_PATH`.
- PostgreSQL isn't published on a host port in the install; the development database keeps `127.0.0.1:5432` under the `dev` profile, with its own volume `myarc-dev-db` as before.
- The runtime image keeps `src/` and `drizzle/` so the worker and `node src/db/migrate.ts` run from it.
