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

A backup on the same disk does not survive the disk. Copy the files somewhere else regularly. This copies them into a `myarc-backups` folder; the trailing `/.` copies the files themselves, so running it again updates the same folder instead of nesting a second one inside it:

```sh
docker compose cp worker:/var/lib/myarc/backups/. ./myarc-backups
```

### Upload to S3-compatible storage

MyARC can also send each backup to a bucket on Amazon S3 or an S3-compatible service such as Backblaze B2, Cloudflare R2, Wasabi or MinIO. It is off by default. The `backup.storage` setting holds whether it is on, the endpoint (leave it empty for Amazon S3), the region, the bucket and the access key ID; `backup.storageSecretKey` holds the secret key, encrypted with the master key. The admin area will have a screen for these settings with a "Test connection" button.

- Give MyARC a key that can only write to that one bucket.
- After each backup, the worker uploads the file under its own name. If the upload fails, it tries again up to 5 times over a few hours; a failed upload shows its error on the job.
- MyARC does not remove old files from the bucket. Set a lifecycle rule on the bucket to delete them after the number of days you want.
- The uploaded file holds the master key, like every backup. Keep the bucket private.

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
