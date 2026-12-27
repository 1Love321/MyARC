# Backups and restore

MyARC backs itself up every night. Each backup is one file in the `myarc-backups` volume, named like `myarc-backup-20261227T100000Z.tar.gz`, holding:

- the whole database,
- uploaded files,
- the master key, which unlocks the passwords and API keys stored in the database.

Because the file holds the master key, keep it as safe as the key: anyone with the file can read the club's stored secrets.

## Schedule and how many to keep

Two settings control backups: `backup.schedule` (default `0 3 * * *`, 03:00 every day in the club's time zone) and `backup.keep` (default 14). After each backup, the oldest files beyond `backup.keep` are removed. The worker reads the schedule when it starts, so restart it after you first set up the club and after changing the schedule: `docker compose restart worker`. Until then, a new install has no scheduled backups.

## Take a backup now

```sh
docker compose run --rm worker backup
```

## Copy backups off the machine

A backup on the same disk does not survive the disk. Copy the files somewhere else regularly:

```sh
docker compose cp worker:/var/lib/myarc/backups ./myarc-backups
```

## Restore

On a fresh install (or the same one), from the folder that holds `docker-compose.yml`:

1. Start MyARC once so the volumes exist: `docker compose up -d --wait`.
2. Copy the backup in: `docker compose cp myarc-backup-20261227T100000Z.tar.gz worker:/var/lib/myarc/backups/`
3. Stop the app and restore:

   ```sh
   docker compose stop web worker
   docker compose run --rm worker restore myarc-backup-20261227T100000Z.tar.gz
   docker compose up -d
   ```

The restore replaces the database, the uploaded files and the master key with the backup's, then brings the database up to this version of MyARC. If the database already has a club, it stops without changing anything; add `--replace` to overwrite it. If the restore fails, the database is left as it was.
