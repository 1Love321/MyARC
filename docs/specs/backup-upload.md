# Backup upload to S3-compatible storage

Requirements: P0-14 (the optional upload; the backups themselves are in [backups.md](backups.md))
Issue: #30 (two pull requests: this one, the upload and the connection test; then the settings screen, which needs the admin area from #21)

## The job

After each backup, the worker copies the archive to an S3-compatible bucket the administrator chose, so a backup survives the loss of the machine.

## Who uses it

The administrator who runs the install. The settings screen with the "Test connection" button comes in the second pull request, on the admin area (#21).

## Acceptance criteria

1. `backup.storage` holds `{ enabled, endpoint, region, bucket, accessKeyId }`, default `{ enabled: false, endpoint: "", region: "", bucket: "", accessKeyId: "" }`, so upload is off by default. `backup.storageSecretKey` is a secret setting (encrypted at rest). The endpoint is empty (Amazon S3) or an `http` or `https` URL without a username or password. No storage setting is read from an environment variable.
2. When `backup.storage.enabled` is true, a successful `backup.create` job, and `docker compose run --rm worker backup`, enqueue one `backup.upload` job with the archive's file name; when it is false, nothing is enqueued.
3. The `backup.upload` handler sends the archive from the backups volume with `@aws-sdk/client-s3` `PutObject`, under its file name as the key, to the club's bucket. It is registered in the worker with 5 retries (5 minutes apart, doubling, at most an hour). A refused or failed upload fails the job with a message that names the bucket and holds the storage service's answer, never the secret key, so the queue retries it and a failed job shows why.
4. A `backup.upload` job whose file name is not a backup archive name, or whose archive is gone, fails without contacting the storage service.
5. `testBackupStorage(clubId)` writes a small `myarc-connection-test.txt` object with the saved settings and returns `{ ok: true }`, or `{ ok: false, reason, detail }` where `reason` is `notConfigured` (bucket, access key ID or secret key empty), `unreachable` (no answer from the endpoint), `refused` (the keys were refused), `noBucket` (no such bucket) or `failed` (any other answer), and `detail` is the service's message without the secret key. The screen turns `reason` into a plain sentence.
6. Tests run the S3 client against a local HTTP server standing in for the storage service; no real bucket is used.

## Screens and states

None in this pull request. The second pull request adds the backup storage settings and the "Test connection" button to the admin area.

## Settings

| Key | Value | Default | Secret |
| --- | --- | --- | --- |
| `backup.storage` | `{ enabled, endpoint, region, bucket, accessKeyId }` | off, all empty | no |
| `backup.storageSecretKey` | text | `""` | yes |

## Out of scope

Pruning old archives in the bucket (use the bucket's lifecycle rules), downloading from the bucket to restore, multipart upload of archives over 5 GB, encrypting archives, and the settings screen (second pull request).

## Assumptions

- The library choice is recorded in [ADR 0024](../adr/0024-s3-client.md).
- The issue's browser settings and "Test connection" button need a signed-in admin area, which #21 builds; an unprotected page that edits storage keys is not acceptable. So the issue is split, as the email transports were (#16, #27): this pull request does the work behind the screen and names #30 without closing it, and #21 is added to the issue's dependencies for the screen.
- With an endpoint set, the client uses path-style addresses (`<endpoint>/<bucket>/<key>`), which MinIO, Backblaze B2, Cloudflare R2 and Wasabi accept; with no endpoint it uses Amazon S3's usual addresses. An empty region is sent as `us-east-1`, and the client follows Amazon's redirect to a bucket in another region (`followRegionRedirects`).
- The client sends checksums only where the service requires them (`requestChecksumCalculation: "WHEN_REQUIRED"`), because several S3-compatible services refuse the newer default checksums. It ignores endpoint URLs, FIPS, dual-stack and defaults-mode values from the environment and AWS config files, and makes one attempt per call (`maxAttempts: 1`): the job queue does the retrying, so each try shows on the job.
- A connection waits at most 10 seconds. An open request fails after 15 seconds of silence for the connection test (it reports `unreachable`) and 2 minutes for an upload, so a silent endpoint never hangs the button or the job, and a large archive is not cut off while it is still moving.
- A job with a bad file name or a missing archive is still retried like any failed upload; it never contacts the service, and the retries end within hours.
- The tests cover the scheduled `backup.create` handler queueing the upload; the `backup` command calls the same `queueBackupUpload` and is not tested separately.
- The pull request is about 550 changed lines (lockfile excluded), over the usual 400; about 270 of them are tests.
- One `PutObject` sends the whole archive, which allows up to 5 GB; a club's backup is far smaller.
- The object key is the archive's file name, at the top of the bucket. Old archives in the bucket are left to the bucket's lifecycle rules (the guide says so).
- The connection test writes, rather than lists, because writing is what backups need and a key allowed only to write is the safe choice; it overwrites the same small object each time.
- The connection test uses the saved settings, so the screen saves before it tests.
- The upload job reads the settings when it runs, so a fixed setting helps the retries. If a later backup prunes the archive before a retry, the job fails as in criterion 4.
