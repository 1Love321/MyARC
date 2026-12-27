# Upgrading MyARC

An upgrade pulls the new image and restarts the containers. Your data stays in the Docker volumes (`myarc-db`, `myarc-uploads`, `myarc-secrets`, `myarc-backups`), which the new containers reuse.

## Before you upgrade

1. Read the release notes: in MyARC, open **About MyARC** in the Officers menu, or read `CHANGELOG.md`.
2. Take a backup (see [Backups and restore](backup.md)):

   ```sh
   docker compose run --rm worker backup
   ```

## Upgrade

In the folder with your `docker-compose.yml`:

```sh
docker compose pull && docker compose up -d
```

`docker compose pull` downloads the new image; `docker compose up -d` replaces the web and worker containers with ones from that image.

When the web container starts, it brings the database up to date (runs the database migrations) before it serves anyone. The worker waits until that is done. You don't run anything by hand. Upgrading straight across several releases works the same way: the migrations of every release you skipped run in order.

Check that it worked:

```sh
docker compose logs web | grep "Database migrations applied."
```

Then open **About MyARC**: it shows the new version.

## If an upgrade fails

If a migration fails, the web container logs `Database migrations failed`, leaves the database exactly as it was, and stops; Docker restarts it and it tries again. MyARC is unavailable until this is fixed. Either:

- wait for a fixed release and run the upgrade again, or
- go back to the version you had: put its version in place of `latest` in the `image:` lines of `docker-compose.yml` (for example `ghcr.io/hawkaz/myarc:0.2.0`) and run `docker compose up -d`.

Going back to an older version works only while the failed upgrade changed nothing. If the new version ran and you still need to go back, restore the backup you took before upgrading, using the older image (see [Backups and restore](backup.md)).

## How upgrades are tested

`src/db/upgrade.test.ts` runs in CI for every change. It builds a database with an earlier release's migrations, fills it with sample data, upgrades it release by release to the current migrations, and checks every row is unchanged.
